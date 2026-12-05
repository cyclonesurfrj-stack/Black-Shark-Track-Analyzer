import { readFile } from 'node:fs/promises';
import { ThinkingLevel, Type, type Part } from '@google/genai';
import { getDecisionsClient, getGeminiClient } from './geminiClient';
import type {
  AnalysisWarning,
  ClubReadinessData,
  DecisionBooleanRisk,
  DecisionMetricScore,
  DecisionsAssessment,
  DecisionSetSlot,
  DspAnalysisResult,
  GroundingIntel,
  GroundingSource,
  RekordboxData,
  TrackAnalysisBundle,
  TrackIdentity,
  TrackSection,
} from '../src/types/analysis';
import type { AudioMetadata } from '../src/services/metadataParser';

const PRIMARY_MODEL = 'gemini-4-hydrogen';
const DECISIONS_MODEL = 'gemini-decision-1';

const CLUB_READINESS_CRITERIA = [
  'Demo crua ou rascunho sem estrutura nem acabamento para pista.',
  'Mix amadora com desequilíbrio grave ou dinâmica inadequada para PA.',
  'Boa produção funcional, mas exige ajustes de EQ/ganho para club.',
  'Pronta para pista profissional com balanço consistente e impacto sólido.',
  'Padrão referência de festival/club com tradução impecável e alto impacto.',
];

const LOW_END_CRITERIA = [
  'Graves fracos, embolados ou fora de fase que colapsam em subwoofers.',
  'Low-end funcional mas com conflito perceptível entre kick e sub-bass.',
  'Sub-grave limpo e bem separado, com punch consistente em sistemas grandes.',
  'Engenharia de low-end de referência, mono-compatível e cirúrgica para PA.',
];

const MIX_IN_CRITERIA = [
  'Difícil de mixar: entrada/saída abrupta sem fraseado claro para DJ.',
  'Mixagem possível mas exige loop manual ou corte agressivo de EQ.',
  'Boa janela de mix-in/mix-out com fraseado previsível em compassos 4/4.',
  'Excelente arquitetura DJ-friendly com intro/outro limpos para transições longas.',
];

const SET_SLOT_CRITERIA: Record<string, string> = {
  warmup: 'Abertura de pista, groove hipnótico, baixa/média intensidade para aquecer o público.',
  builder: 'Construção progressiva de energia, transição entre abertura e horário de pico.',
  peak_time: 'Horário nobre de pista lotada, máximo impacto rítmico e drops explosivos.',
  closing: 'Encerramento emocional, melódico ou intenso para a reta final da noite.',
  afterhours: 'Atmosfera profunda, hipnótica, minimalista ou psicodélica para madrugada/after.',
};

const SET_SLOT_LABELS: Record<string, string> = {
  warmup: 'Warm-up',
  builder: 'Builder / Transição',
  peak_time: 'Peak-Time',
  closing: 'Closing',
  afterhours: 'Afterhours',
};

interface CoreStructuredAnalysis {
  structure: TrackSection[];
  rekordbox: RekordboxData;
  clubReadiness: ClubReadinessData;
  trackIdentity: TrackIdentity;
}

function buildDspContextBlock(
  dsp: DspAnalysisResult | null,
  metadata: AudioMetadata | null,
  originalName: string,
): string {
  const lines: string[] = [`Arquivo alvo: ${originalName}`];

  if (
    metadata &&
    (metadata.title ||
      metadata.artist ||
      metadata.genre ||
      metadata.album ||
      metadata.encodedBpm !== undefined ||
      metadata.initialKey ||
      metadata.encoderSoftware)
  ) {
    lines.push(
      `Tags locais embutidas (${metadata.tagSource ?? metadata.containerFormat ?? 'ID3/RIFF'}): Título="${metadata.title ?? 'N/D'}", Artista="${metadata.artist ?? 'N/D'}", Álbum="${metadata.album ?? 'N/D'}", Ano="${metadata.year ?? 'N/D'}", Gênero="${metadata.genre ?? 'N/D'}", BPM Codificado="${metadata.encodedBpm ?? 'N/D'}", Tom Inicial="${metadata.initialKey ?? 'N/D'}", Encoder="${metadata.encoderSoftware ?? 'N/D'}", SHA-256="${metadata.sha256 ? metadata.sha256.slice(0, 16) : 'N/D'}..."`,
    );
  }

  if (dsp) {
    lines.push(
      'Medições Físicas Determinísticas (Web Audio DSP - VERDADE FÍSICA MEDIDA):',
      `- BPM DSP Exato: ${dsp.bpm.toFixed(2)} BPM (Confiança: ${dsp.bpmConfidence}%, Meio-tempo: ${dsp.halfTimeBpm.toFixed(2)}, Dobro-tempo: ${dsp.doubleTimeBpm.toFixed(2)})`,
      `- 1º Downbeat (Kick 1.1.1): ${dsp.firstDownbeatSeconds.toFixed(2)}s`,
      `- Estabilidade / Tempo Drift: ${dsp.stabilityClass} (Desvio: ±${dsp.driftBpm.toFixed(2)} BPM, Faixa: ${dsp.minSegmentBpm.toFixed(1)}–${dsp.maxSegmentBpm.toFixed(1)} BPM)`,
      `- Duração Exata: ${dsp.durationSeconds.toFixed(1)}s | Sample Rate: ${dsp.sampleRate} Hz | Canais: ${dsp.channels}`,
      `- True Peak: ${dsp.peakDbfs.toFixed(2)} dBFS | RMS: ${dsp.rmsDbfs.toFixed(2)} dBFS | LUFS Integrado Est.: ${dsp.estimatedLufs.toFixed(2)} LUFS | Crest Factor: ${dsp.crestFactorDb.toFixed(2)} dB`,
      `- Correlação de Fase Estéreo: ${dsp.stereoCorrelation.toFixed(2)} (${dsp.monoCompatibility})`,
      `- Balanço Espectral Medido: Sub/Low (<250Hz) ${dsp.spectralBalance.lowPercent}%, Mid (250Hz–4kHz) ${dsp.spectralBalance.midPercent}%, High/Air (>4kHz) ${dsp.spectralBalance.highPercent}%`,
    );

    if (dsp.spectrometrySummary) {
      const s = dsp.spectrometrySummary;
      const bandsText = s.separatedBands
        .map(
          (b) =>
            `${b.label} (${b.shortLabel}): Pico ${b.peakDbfs.toFixed(1)} dBFS / RMS ${b.rmsDbfs.toFixed(1)} dBFS / Foco ${b.dominantHz.toFixed(1)}Hz (${b.energyPercent.toFixed(1)}%)`,
        )
        .join('; ');
      const peaksText = s.dominantPeaks
        .slice(0, 8)
        .map((p) => `${p.hz.toFixed(1)}Hz (${p.note}, ${p.peakDbfs.toFixed(1)} dBFS)`)
        .join(', ');
      lines.push(
        `- Espectrometria de Precisão (${s.minHz} Hz – ${s.maxHz} Hz, resolução ${s.binResolutionHz} Hz/bin, SEM corte em 20 Hz):`,
        `  · Infra-Sub 15–20 Hz: Pico ${s.infraSub15To20PeakDbfs.toFixed(1)} dBFS, RMS ${s.infraSub15To20RmsDbfs.toFixed(1)} dBFS (15 Hz: ${s.probe15HzPeakDbfs.toFixed(1)} dBFS | 17 Hz: ${s.probe17HzPeakDbfs.toFixed(1)} dBFS)`,
        `  · 12 Bandas Separadas: ${bandsText}`,
        peaksText ? `  · Picos Dominantes (15–2200 Hz): ${peaksText}` : '',
      );
    }
  }

  return lines.filter(Boolean).join('\n');
}

async function waitForFileActive(fileName: string): Promise<void> {
  const ai = getGeminiClient();
  const maxAttempts = 20;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const status = await ai.files.get({ name: fileName });
    if (!status.state || status.state === 'ACTIVE') {
      return;
    }
    if (status.state === 'FAILED') {
      throw new Error('Falha no processamento do arquivo de áudio pela Gemini Files API.');
    }
    await new Promise((resolve) => setTimeout(resolve, 600));
  }
}

async function runCoreStructuredAnalysis(
  audioPart: Part,
  dspContext: string,
): Promise<CoreStructuredAnalysis> {
  const ai = getGeminiClient();

  const response = await ai.models.generateContent({
    model: PRIMARY_MODEL,
    contents: {
      parts: [
        audioPart,
        {
          text: `Você é um engenheiro de áudio sênior e especialista em preparação de repertório DJ (Rekordbox/CDJ).
Use o áudio anexado e as medições físicas determinísticas abaixo para produzir uma análise estrutural e técnica rigorosa.
IMPORTANTE: Respeite o BPM medido pelo motor DSP (ou sua oitava exata ÷2/×2 caso o gênero exija como Drum & Bass / Halftime / Dubstep) e garanta que todos os timestamps de estrutura estejam dentro da duração exata da faixa.

${dspContext}

Retorne estritamente JSON seguindo o schema definido.`,
        },
      ],
    },
    config: {
      thinkingConfig: {
        thinkingLevel: ThinkingLevel.XHIGH,
      },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          structure: {
            type: Type.ARRAY,
            description: 'Arranjo musical cronológico completo (Intro, Build-up, Drop, Breakdown, Verse, Chorus, Outro, etc.).',
            items: {
              type: Type.OBJECT,
              properties: {
                section: { type: Type.STRING },
                start_time_seconds: { type: Type.NUMBER },
                end_time_seconds: { type: Type.NUMBER },
              },
              required: ['section', 'start_time_seconds', 'end_time_seconds'],
            },
          },
          rekordbox: {
            type: Type.OBJECT,
            properties: {
              bpm: { type: Type.NUMBER, description: 'BPM exato ancorado na medição DSP (arredondado para até 1 casa decimal).' },
              bpm_confidence: { type: Type.STRING, enum: ['Alta', 'Média', 'Baixa'] },
              camelot_key: { type: Type.STRING, description: 'Notação Camelot (ex: 8A, 11B).' },
              key_confidence: { type: Type.STRING, enum: ['Alta', 'Média', 'Baixa'] },
              genre: { type: Type.STRING, description: 'Gênero eletrônico principal padronizado.' },
              genre_confidence: { type: Type.STRING, enum: ['Alta', 'Média', 'Baixa'] },
              genre_details: { type: Type.STRING, description: 'Subgêneros, vertentes e influências específicas.' },
              energy_rating: { type: Type.NUMBER, description: 'Nota de energia de pista de 1 a 5.' },
              comments: { type: Type.STRING, description: 'Comentário técnico conciso pronto para campo Comments do Rekordbox, incluindo dica de EQ/transição.' },
            },
            required: [
              'bpm',
              'bpm_confidence',
              'camelot_key',
              'key_confidence',
              'genre',
              'genre_confidence',
              'genre_details',
              'energy_rating',
              'comments',
            ],
          },
          clubReadiness: {
            type: Type.OBJECT,
            properties: {
              level: { type: Type.STRING, enum: ['Alta', 'Média', 'Baixa'] },
              justification: { type: Type.STRING, description: 'Parecer técnico objetivo em 1-2 frases baseado no áudio e nas medições DSP.' },
            },
            required: ['level', 'justification'],
          },
          trackIdentity: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: 'Título identificado ou referência mais próxima.' },
              artist: { type: Type.STRING, description: 'Artista identificado ou referência sonora mais próxima.' },
            },
            required: ['title', 'artist'],
          },
        },
        required: ['structure', 'rekordbox', 'clubReadiness', 'trackIdentity'],
      },
    },
  });

  if (!response.text) {
    throw new Error('Resposta vazia na análise estrutural e Rekordbox.');
  }

  return JSON.parse(response.text) as CoreStructuredAnalysis;
}

async function runTrackReview(audioPart: Part, dspContext: string): Promise<string> {
  const ai = getGeminiClient();
  const response = await ai.models.generateContent({
    model: PRIMARY_MODEL,
    contents: {
      parts: [
        audioPart,
        {
          text: `Analise o áudio e os dados físicos abaixo e produza um relatório técnico de inteligência musical em Markdown direto e objetivo, sem frases introdutórias ou conversacionais.

${dspContext}

Propriedades obrigatórias:
- BPM Confirmado e Comportamento Rítmico (incluindo avaliação de estabilidade/deriva)
- Tom (Key / Camelot) e Perfil Harmônico
- Gênero Principal e Subgêneros / Influências
- Nível de Energia (1-10) e Danceability
- Timbres Predominantes e Presença Vocal
- Estrutura e Estratégia de Mix-In / Mix-Out para DJ (ponto de corte de graves / EQ)
- Veredito de Prontidão para Pista ("Club Readiness")

Use subtítulos Markdown (###) limpos e foco total em dados acionáveis.`,
        },
      ],
    },
    config: {
      thinkingConfig: {
        thinkingLevel: ThinkingLevel.HIGH,
      },
    },
  });

  if (!response.text) {
    throw new Error('Resposta vazia no relatório tático da faixa.');
  }
  return response.text;
}

async function runSoundDesignAudit(audioPart: Part, dspContext: string): Promise<string> {
  const ai = getGeminiClient();
  const response = await ai.models.generateContent({
    model: PRIMARY_MODEL,
    contents: {
      parts: [
        audioPart,
        {
          text: `Engenharia Reversa de Sound Design: disseque as escolhas de síntese, textura e produção deste áudio em Markdown direto e técnico (sem introduções).

${dspContext}

Especifique os vetores abaixo:
- Tipos de Síntese Predominantes (FM, Wavetable, Subtrativa analógica, Granular, etc.)
- Arquitetura de Bateria e Percussão (origem dos transientes, drum machines, saturação, groove/swing)
- Construção de Baixo e Low End (sub-bass, camadas de mid-bass, sidechain e envelope)
- Leads, Pads, Vocais e Cadeia de FX (detune, reverbs, delays, automações de filtro)
- Estética de Estúdio (perfil analógico/vintage vs workflow digital moderno)`,
        },
      ],
    },
    config: {
      thinkingConfig: {
        thinkingLevel: ThinkingLevel.HIGH,
      },
    },
  });

  if (!response.text) {
    throw new Error('Resposta vazia na auditoria de Sound Design.');
  }
  return response.text;
}

async function runMixMasterAudit(audioPart: Part, dspContext: string): Promise<string> {
  const ai = getGeminiClient();
  const response = await ai.models.generateContent({
    model: PRIMARY_MODEL,
    contents: {
      parts: [
        audioPart,
        {
          text: `Auditoria de Engenharia de Mixagem e Masterização focada em sistemas de som de Club (PA).
IMPORTANTE: Baseie seu diagnóstico tanto na escuta do áudio quanto nas medições físicas reais (True Peak dBFS, LUFS, Crest Factor, Correlação Estéreo e Balanço Espectral) fornecidas abaixo. Apresente em Markdown seco e objetivo, sem texto introdutório.

${dspContext}

Especifique:
- Equilíbrio Tonal de Frequências (Sub/Graves, Médios, Agudos/Air)
- Dinâmica, Loudness e Compressão (interpretação do LUFS e Crest Factor medidos + preservação de transientes)
- Headroom, True Peak e Saturação / Limiting (risco de inter-sample clipping ou distorção indesejada)
- Imagem Estéreo e Compatibilidade Mono (interpretação da correlação de fase medida)
- Boletim Técnico Final (aprovado para club ou lista exata de correções prioritárias)`,
        },
      ],
    },
    config: {
      thinkingConfig: {
        thinkingLevel: ThinkingLevel.HIGH,
      },
    },
  });

  if (!response.text) {
    throw new Error('Resposta vazia na auditoria de Mixagem e Masterização.');
  }
  return response.text;
}

async function runDecisionsAssessment(
  audioBase64: string,
  mimeType: string,
  dspContext: string,
): Promise<DecisionsAssessment> {
  const decisionsAi = getDecisionsClient();

  const result = await decisionsAi.decisions.create({
    model: DECISIONS_MODEL,
    input: [
      {
        type: 'text',
        text: `Evaluate this electronic/club audio track using both the audio signal and the measured acoustic DSP telemetry.\n${dspContext}\n`,
      },
      {
        type: 'audio',
        data: audioBase64,
        mime_type: mimeType,
      },
    ],
    questions: {
      club_readiness: {
        type: 'score',
        instructions:
          'How ready is this audio track to be played directly on a large professional club sound system?',
        criteria: CLUB_READINESS_CRITERIA,
      },
      low_end_translation: {
        type: 'score',
        instructions:
          'How clean, punchy, and well-translated are the kick and sub-bass frequencies for club subwoofers?',
        criteria: LOW_END_CRITERIA,
      },
      mix_in_cleanliness: {
        type: 'score',
        instructions:
          'How DJ-friendly are the intro, phrasing, and rhythm structure for clean beatmatched mixing?',
        criteria: MIX_IN_CRITERIA,
      },
      vocal_clash_risk: {
        type: 'noul',
        instructions:
          'Does this track have prominent or dense vocals that create a high risk of vocal clash during long DJ transitions?',
        criteria: {
          true_description:
            'Frequent lead vocals, lyrics, or prominent vocal hooks across major sections.',
          false_description:
            'Purely instrumental or sparse minimal vocal chops with low clash risk.',
        },
      },
      set_slot: {
        type: 'choice',
        instructions:
          'Which DJ set time slot best fits the energy, tempo, and mood of this track?',
        criteria: SET_SLOT_CRITERIA,
      },
    },
  });

  const answers = result.answers;
  if (!answers) {
    throw new Error('Decisions API não retornou respostas calibradas para este áudio.');
  }

  const mapScore = (
    key: 'club_readiness' | 'low_end_translation' | 'mix_in_cleanliness',
    criteriaList: string[],
  ): DecisionMetricScore => {
    const ans = answers[key];
    if (!ans || ans.type !== 'score') {
      throw new Error(`Resposta calibrada ausente para ${key}.`);
    }
    const maxScore = criteriaList.length - 1;
    const normalizedPercent = Math.round((ans.score / maxScore) * 100);
    const topEntry = Object.entries(ans.probabilities).sort(([, a], [, b]) => b - a)[0];
    const topIndex = topEntry ? Number(topEntry[0]) : Math.round(ans.score);
    const topLabel = criteriaList[topIndex] ?? criteriaList[0];

    return {
      score: Number(ans.score.toFixed(2)),
      maxScore,
      normalizedPercent,
      confidencePercent: Math.round(ans.confidence * 100),
      topLabel,
    };
  };

  const vocalAns = answers.vocal_clash_risk;
  if (!vocalAns || vocalAns.type !== 'noul') {
    throw new Error('Resposta calibrada ausente para vocal_clash_risk.');
  }
  const vocalClashRisk: DecisionBooleanRisk = {
    probabilityPercent: Math.round(vocalAns.noul * 100),
    confidencePercent: Math.round(vocalAns.confidence * 100),
    highRisk: vocalAns.noul >= 0.5,
  };

  const slotAns = answers.set_slot;
  if (!slotAns || slotAns.type !== 'choice') {
    throw new Error('Resposta calibrada ausente para set_slot.');
  }

  const slotKey = (
    slotAns.choice in SET_SLOT_LABELS ? slotAns.choice : 'peak_time'
  ) as DecisionSetSlot['slot'];

  const slotProbabilities = Object.entries(slotAns.probabilities)
    .map(([key, prob]) => ({
      key,
      label: SET_SLOT_LABELS[key] ?? key,
      percent: Math.round(prob * 100),
    }))
    .sort((a, b) => b.percent - a.percent);

  return {
    clubReadiness: mapScore('club_readiness', CLUB_READINESS_CRITERIA),
    lowEndTranslation: mapScore('low_end_translation', LOW_END_CRITERIA),
    mixInCleanliness: mapScore('mix_in_cleanliness', MIX_IN_CRITERIA),
    vocalClashRisk,
    setSlot: {
      slot: slotKey,
      slotLabel: SET_SLOT_LABELS[slotKey],
      confidencePercent: Math.round(slotAns.confidence * 100),
      probabilities: slotProbabilities,
    },
  };
}

async function runGroundingIntel(
  metadata: AudioMetadata | null,
  originalName: string,
  dsp: DspAnalysisResult | null,
): Promise<GroundingIntel> {
  const ai = getGeminiClient();

  const queryHint = [
    metadata?.artist ? `Artista: ${metadata.artist}` : null,
    metadata?.title ? `Título: ${metadata.title}` : null,
    `Arquivo: ${originalName.replace(/\.[^/.]+$/, '')}`,
    dsp ? `BPM medido: ${dsp.bpm.toFixed(1)}` : null,
    metadata?.genre ? `Gênero tag: ${metadata.genre}` : null,
  ]
    .filter(Boolean)
    .join(' | ');

  const response = await ai.models.generateContent({
    model: PRIMARY_MODEL,
    contents: `Pesquise na web (Beatport, Discogs, 1001Tracklists, catálogos de gravadoras) informações verificáveis sobre esta faixa ou artista de música eletrônica:
${queryHint}

Responda em português, de forma curta e objetiva (máx. 4 linhas em texto limpo): informe se há lançamento oficial encontrado (gravadora, ano, gênero/catálogo ou artistas de referência próximos). Se for uma faixa inédita/demo sem correspondência confirmada na web, informe isso claramente sem inventar dados.`,
    config: {
      tools: [{ googleSearch: {} }],
    },
  });

  const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const seenUris = new Set<string>();
  const sources: GroundingSource[] = [];

  for (const chunk of rawChunks) {
    const uri = chunk.web?.uri;
    const title = chunk.web?.title;
    if (uri && !seenUris.has(uri)) {
      seenUris.add(uri);
      sources.push({
        title: title?.trim() || uri,
        uri,
      });
    }
  }

  return {
    summary: response.text?.trim() || 'Nenhuma referência web conclusiva encontrada.',
    sources: sources.slice(0, 6),
  };
}

export async function runMultiModelTrackAnalysis(params: {
  filePath: string;
  originalName: string;
  mimeType: string;
  dsp: DspAnalysisResult | null;
  metadata: AudioMetadata | null;
}): Promise<TrackAnalysisBundle> {
  const ai = getGeminiClient();
  const warnings: AnalysisWarning[] = [];
  let uploadedFileName: string | null = null;

  const dspContext = buildDspContextBlock(params.dsp, params.metadata, params.originalName);

  try {
    // 1. Upload audio ONCE via Gemini Files API (eliminates 7x repeated Base64 transfers)
    const uploaded = await ai.files.upload({
      file: params.filePath,
      config: {
        mimeType: params.mimeType,
        displayName: params.originalName.slice(0, 120),
      },
    });

    if (!uploaded.uri || !uploaded.name) {
      throw new Error('Gemini Files API não retornou URI válido após upload.');
    }

    uploadedFileName = uploaded.name;

    await waitForFileActive(uploaded.name);

    const fileAudioPart: Part = {
      fileData: {
        fileUri: uploaded.uri,
        mimeType: params.mimeType,
      },
    };

    // Read base64 once on server for Decisions API (v1beta direct multimodal block)
    const fileBuffer = await readFile(params.filePath);
    const audioBase64 = fileBuffer.toString('base64');

    // 2. Execute all specialized models in parallel with isolated failure handling
    const [coreRes, reviewRes, soundRes, mixRes, decisionsRes, groundingRes] =
      await Promise.allSettled([
        runCoreStructuredAnalysis(fileAudioPart, dspContext),
        runTrackReview(fileAudioPart, dspContext),
        runSoundDesignAudit(fileAudioPart, dspContext),
        runMixMasterAudit(fileAudioPart, dspContext),
        runDecisionsAssessment(audioBase64, params.mimeType, dspContext),
        runGroundingIntel(params.metadata, params.originalName, params.dsp),
      ]);

    const extractWarning = (module: string, reason: unknown) => {
      const msg = reason instanceof Error ? reason.message : 'Erro desconhecido no módulo.';
      warnings.push({ module, message: msg });
    };

    let coreData: CoreStructuredAnalysis | null = null;
    if (coreRes.status === 'fulfilled') {
      coreData = coreRes.value;
    } else {
      extractWarning('Estrutura & Rekordbox (Thinking XHIGH)', coreRes.reason);
    }

    const trackReview =
      reviewRes.status === 'fulfilled'
        ? reviewRes.value
        : (extractWarning('Relatório de Inteligência', reviewRes.reason), null);

    const soundDesign =
      soundRes.status === 'fulfilled'
        ? soundRes.value
        : (extractWarning('Auditoria Sound Design', soundRes.reason), null);

    const mixMaster =
      mixRes.status === 'fulfilled'
        ? mixRes.value
        : (extractWarning('Auditoria Mix & Master', mixRes.reason), null);

    const decisions =
      decisionsRes.status === 'fulfilled'
        ? decisionsRes.value
        : (extractWarning('Decisions API (Prontidão Calibrada)', decisionsRes.reason), null);

    const grounding =
      groundingRes.status === 'fulfilled'
        ? groundingRes.value
        : (extractWarning('Google Search Grounding', groundingRes.reason), null);

    // If ALL core AI analyses failed, propagate the primary upstream error clearly
    if (!coreData && !trackReview && !soundDesign && !mixMaster && !decisions) {
      const primaryMessage =
        warnings[0]?.message || 'Todos os módulos de análise falharam ao processar o áudio.';
      throw new Error(primaryMessage);
    }

    return {
      structure: coreData?.structure ?? [],
      rekordbox: coreData?.rekordbox ?? null,
      clubReadiness: coreData?.clubReadiness ?? null,
      trackIdentity: coreData?.trackIdentity ?? null,
      trackReview,
      soundDesign,
      mixMaster,
      decisions,
      grounding,
      warnings,
      engineMeta: {
        primaryModel: PRIMARY_MODEL,
        decisionsModel: DECISIONS_MODEL,
        thinkingLevel: 'XHIGH',
        usedFilesApi: true,
      },
    };
  } finally {
    if (uploadedFileName) {
      try {
        await ai.files.delete({ name: uploadedFileName });
      } catch {
        // Non-fatal remote cleanup
      }
    }
  }
}
