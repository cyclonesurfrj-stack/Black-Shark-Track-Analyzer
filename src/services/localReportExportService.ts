import type { AudioMetadata } from './metadataParser';
import type {
  ClubReadinessData,
  DecisionsAssessment,
  DspAnalysisResult,
  GroundingIntel,
  RekordboxData,
  TrackIdentity,
  TrackSection,
} from '../types/analysis';

export interface LocalReportPayload {
  targetFileName: string;
  fileSizeBytes?: number;
  dsp?: DspAnalysisResult | null;
  decisions?: DecisionsAssessment | null;
  grounding?: GroundingIntel | null;
  audioMetadata?: AudioMetadata | null;
  trackIdentity?: TrackIdentity | null;
  clubReadiness?: ClubReadinessData | null;
  rekordbox?: RekordboxData | null;
  structure?: TrackSection[] | null;
  trackReview?: string | null;
  soundDesign?: string | null;
  mixMaster?: string | null;
}

export type LocalReportFormat = 'md' | 'txt';

function slugifyTrackName(rawName: string): string {
  const withoutExt = rawName.replace(/\.[^/.]+$/, '').trim();
  const normalized = withoutExt
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase();
  return normalized.slice(0, 64) || 'faixa_analisada';
}

function formatClock(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return 'N/D';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB (${bytes.toLocaleString('pt-BR')} bytes)`;
}

function stripMarkdownSyntax(md: string): string {
  return md
    .replace(/^#{1,6}\s+/gm, '>> ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
}

function buildCrossCheckLines(payload: LocalReportPayload): string[] {
  const meta = payload.audioMetadata;
  const dsp = payload.dsp;
  const rb = payload.rekordbox;
  const ident = payload.trackIdentity;
  const lines: string[] = [];

  const encodedBpm = meta?.encodedBpm;
  const measuredBpm = dsp?.bpm;
  if (encodedBpm !== undefined && measuredBpm !== undefined) {
    const delta = Math.round((measuredBpm - encodedBpm) * 100) / 100;
    const status =
      Math.abs(delta) <= 0.6
        ? 'CONVERGENTE'
        : Math.abs(measuredBpm - encodedBpm * 2) <= 1.2 ||
            Math.abs(measuredBpm * 2 - encodedBpm) <= 1.2
          ? 'OITAVA (÷2 / ×2)'
          : `DIVERGÊNCIA (${delta > 0 ? '+' : ''}${delta.toFixed(2)} BPM)`;
    lines.push(
      `BPM: Tag ID3 = ${encodedBpm.toFixed(2)} BPM | Medição DSP = ${measuredBpm.toFixed(2)} BPM -> [${status}]`,
    );
  } else {
    lines.push(
      `BPM: Tag ID3 = ${encodedBpm !== undefined ? `${encodedBpm.toFixed(2)} BPM` : 'Ausente'} | Medição DSP = ${measuredBpm !== undefined ? `${measuredBpm.toFixed(2)} BPM` : 'N/D'}`,
    );
  }

  lines.push(
    `Tonalidade: Tag ID3 = ${meta?.initialKey || 'Ausente'} | Camelot Analisada = ${rb?.camelot_key || 'N/D'}`,
  );
  lines.push(
    `Gênero: Tag ID3 = ${meta?.genre || 'Ausente'} | Classificação Sônica = ${rb?.genre || 'N/D'}`,
  );
  lines.push(
    `Autoria: Tag Original = ${meta?.artist || 'Ausente'} — ${meta?.title || 'Ausente'} | Identificação Sônica = ${ident ? `${ident.artist} — ${ident.title}` : 'N/D'}`,
  );

  return lines;
}

export function buildMarkdownReportContent(payload: LocalReportPayload): string {
  const nowStr = new Date().toLocaleString('pt-BR');
  const title =
    payload.audioMetadata?.title ||
    payload.trackIdentity?.title ||
    payload.targetFileName.replace(/\.[^/.]+$/, '');
  const artist =
    payload.audioMetadata?.artist || payload.trackIdentity?.artist || 'Desconhecido';

  const sections: string[] = [
    `# BLACK SHARK INNOVATION — DOSSIÊ DE INTELIGÊNCIA SONORA`,
    ``,
    `- **Faixa Alvo:** ${artist} — ${title}`,
    `- **Arquivo Original:** \`${payload.targetFileName}\` (${formatBytes(payload.fileSizeBytes ?? payload.audioMetadata?.fileSizeBytes)})`,
    `- **Emitido em:** ${nowStr}`,
  ];

  if (payload.audioMetadata?.sha256) {
    sections.push(`- **Assinatura SHA-256:** \`${payload.audioMetadata.sha256}\``);
  }

  // 1. Cryptographic Local Metadata & Cross-Check
  if (payload.audioMetadata) {
    const m = payload.audioMetadata;
    sections.push(
      ``,
      `---`,
      ``,
      `## 1. Auditoria Criptográfica de Metadados Locais & Cross-Check`,
      ``,
      `- **Contêiner Binário:** ${m.containerFormat || 'N/D'} (${m.tagSource || 'N/D'})`,
      `- **Autor Original (Tag):** ${m.artist || 'Ausente'}`,
      `- **Título Original (Tag):** ${m.title || 'Ausente'}`,
      `- **Álbum / Ano:** ${m.album || 'Ausente'} (${m.year || 'Sem ano'})`,
      `- **BPM Codificado (Tag):** ${m.encodedBpm !== undefined ? `${m.encodedBpm.toFixed(2)} BPM` : 'Ausente'}`,
      `- **Tonalidade Inicial (Tag):** ${m.initialKey || 'Ausente'}`,
      `- **Software / Encoder:** ${m.encoderSoftware || 'Não declarado'}`,
      `- **ISRC:** ${m.isrc || 'Não declarado'}`,
      `- **Capa Incorporada:** ${m.coverArtDataUrl ? `Presente (${m.coverArtMime || 'Imagem Base64'})` : 'Ausente no binário'}`,
      ``,
      `### Cross-Check Forense (Tags Duras vs. Medição Fria)`,
      ...buildCrossCheckLines(payload).map((line) => `- ${line}`),
    );
  }

  // 2. Deterministic DSP & 15–2200 Hz Spectrometry
  if (payload.dsp) {
    const d = payload.dsp;
    sections.push(
      ``,
      `---`,
      ``,
      `## 2. Telemetria Física Determinística (DSP & Espectrometria 15–2200 Hz)`,
      ``,
      `- **BPM Exato DSP:** ${d.bpm.toFixed(2)} BPM (Confiança: ${d.bpmConfidence}% | ÷2: ${d.halfTimeBpm.toFixed(2)} | ×2: ${d.doubleTimeBpm.toFixed(2)})`,
      `- **1º Downbeat (Kick 1.1.1):** ${d.firstDownbeatSeconds.toFixed(2)}s`,
      `- **Estabilidade / Tempo Drift:** ${d.stabilityClass} (±${d.driftBpm.toFixed(2)} BPM | Faixa ${d.minSegmentBpm.toFixed(2)}–${d.maxSegmentBpm.toFixed(2)} BPM)`,
      `- **Duração / Sample Rate:** ${formatClock(d.durationSeconds)} (${d.durationSeconds.toFixed(1)}s) | ${d.sampleRate} Hz | ${d.channels} canais`,
      `- **Loudness & Dinâmica:** LUFS Est. ${d.estimatedLufs.toFixed(2)} LUFS | True Peak ${d.peakDbfs.toFixed(2)} dBFS | RMS ${d.rmsDbfs.toFixed(2)} dBFS | Crest Factor ${d.crestFactorDb.toFixed(2)} dB`,
      `- **Correlação de Fase Estéreo:** ${d.stereoCorrelation.toFixed(2)} (${d.monoCompatibility})`,
      `- **Balanço de Energia Global:** Sub/Low (<250 Hz) ${d.spectralBalance.lowPercent}% · Mid (250 Hz–4 kHz) ${d.spectralBalance.midPercent}% · High (>4 kHz) ${d.spectralBalance.highPercent}%`,
    );

    if (d.spectrometrySummary) {
      const s = d.spectrometrySummary;
      sections.push(
        ``,
        `### Espectrômetro de Precisão (${s.minHz} Hz – ${s.maxHz} Hz · Sem Corte em 20 Hz · ${s.binResolutionHz.toFixed(2)} Hz/bin)`,
        `- **Sonda Infra-Sub Direta:** 15 Hz = ${s.probe15HzPeakDbfs.toFixed(1)} dBFS | 17 Hz = ${s.probe17HzPeakDbfs.toFixed(1)} dBFS | Faixa 15–20 Hz Pico = ${s.infraSub15To20PeakDbfs.toFixed(1)} dBFS`,
        ``,
        `| Banda Separada | Faixa (Hz) | Pico (dBFS) | RMS (dBFS) | Energia | Foco Dominante |`,
        `| :--- | :--- | :---: | :---: | :---: | :--- |`,
        ...s.separatedBands.map(
          (b) =>
            `| ${b.label} | ${b.shortLabel} | ${b.peakDbfs.toFixed(1)} | ${b.rmsDbfs.toFixed(1)} | ${b.energyPercent.toFixed(1)}% | ${b.dominantHz.toFixed(1)} Hz (${b.dominantNote}) |`,
        ),
      );
    }
  }

  // 3. Club Readiness & Calibrated Decisions Matrix
  if (payload.clubReadiness || payload.decisions) {
    sections.push(``, `---`, ``, `## 3. Prontidão de Pista & Matriz de Decisão Calibrada`, ``);
    if (payload.clubReadiness) {
      sections.push(
        `- **Prontidão de Pista:** **${payload.clubReadiness.level}** — ${payload.clubReadiness.justification}`,
      );
    }
    if (payload.decisions) {
      const dec = payload.decisions;
      sections.push(
        `- **Slot Recomendado no Set:** ${dec.setSlot.slotLabel} (Confiança: ${dec.setSlot.confidencePercent}%)`,
        `- **Club Readiness Calibrado:** ${dec.clubReadiness.normalizedPercent}% (${dec.clubReadiness.topLabel})`,
        `- **Tradução de Sub-Graves (PA):** ${dec.lowEndTranslation.normalizedPercent}% (${dec.lowEndTranslation.topLabel})`,
        `- **Limpeza de Mix-In / Mix-Out:** ${dec.mixInCleanliness.normalizedPercent}% (${dec.mixInCleanliness.topLabel})`,
        `- **Risco de Conflito Vocal:** ${dec.vocalClashRisk.probabilityPercent}% (${dec.vocalClashRisk.highRisk ? 'Alto Risco' : 'Controlado'})`,
      );
    }
  }

  // 4. Rekordbox & Timeline Structure
  if (payload.rekordbox) {
    const r = payload.rekordbox;
    sections.push(
      ``,
      `---`,
      ``,
      `## 4. Telemetria Rekordbox & Preparação de Pista`,
      ``,
      `- **BPM Catalogação:** ${r.bpm} (${r.bpm_confidence})`,
      `- **Camelot Key:** ${r.camelot_key} (${r.key_confidence})`,
      `- **Gênero / Subgênero:** ${r.genre} (${r.genre_confidence}) — ${r.genre_details}`,
      `- **Energia (1–10):** ${r.energy_rating}/10`,
      `- **Cue / Comentário Tático:** ${r.comments}`,
    );
  }

  if (payload.structure && payload.structure.length > 0) {
    sections.push(
      ``,
      `### Mapa Estrutural Cronológico`,
      ...payload.structure.map(
        (sec) =>
          `- **${sec.section}:** ${formatClock(sec.start_time_seconds)} – ${formatClock(sec.end_time_seconds)} (${sec.start_time_seconds}s → ${sec.end_time_seconds}s)`,
      ),
    );
  }

  // 5. External Sonic Context / Grounding
  if (payload.grounding) {
    sections.push(
      ``,
      `---`,
      ``,
      `## 5. Contexto Sônico & Referências Verificadas`,
      ``,
      payload.grounding.summary,
    );
    if (payload.grounding.sources.length > 0) {
      sections.push(
        ``,
        `### Fontes Consultadas`,
        ...payload.grounding.sources.map((src) => `- [${src.title}](${src.uri})`),
      );
    }
  }

  // 6. Deep Engineering Reports
  if (payload.trackReview) {
    sections.push(
      ``,
      `---`,
      ``,
      `## 6. Relatório de Inteligência da Faixa`,
      ``,
      payload.trackReview.trim(),
    );
  }

  if (payload.soundDesign) {
    sections.push(
      ``,
      `---`,
      ``,
      `## 7. Engenharia Reversa de Sound Design`,
      ``,
      payload.soundDesign.trim(),
    );
  }

  if (payload.mixMaster) {
    sections.push(
      ``,
      `---`,
      ``,
      `## 8. Auditoria de Mixagem e Masterização`,
      ``,
      payload.mixMaster.trim(),
    );
  }

  sections.push(
    ``,
    `---`,
    `*Relatório gerado localmente por BLACK SHARK INNOVATION — Propriedade Operacional BLCKSHRK.*`,
    ``,
  );

  return sections.join('\n');
}

export function buildPlainTextReportContent(payload: LocalReportPayload): string {
  const md = buildMarkdownReportContent(payload);
  const divider = '========================================================================';
  const plain = stripMarkdownSyntax(md)
    .replace(/^---$/gm, divider)
    .replace(/^\|\s*:?-+:?\s*\|.*$/gm, '')
    .replace(/^\|\s*(.*?)\s*\|$/gm, (_, row: string) =>
      row
        .split('|')
        .map((col) => col.trim())
        .join('  |  '),
    )
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1 ($2)')
    .replace(/\n{3,}/g, '\n\n');

  return `${divider}\n${plain}`;
}

/**
 * Packages the analysis report into a local Blob (.md or .txt) and triggers an
 * instant client-side download without any server roundtrip.
 */
export function downloadLocalIntelligenceReport(
  payload: LocalReportPayload,
  format: LocalReportFormat,
): string {
  const baseSlug = slugifyTrackName(
    payload.audioMetadata?.title || payload.targetFileName || 'faixa',
  );
  const filename = `black_shark_report_${baseSlug}.${format}`;

  const content =
    format === 'md'
      ? buildMarkdownReportContent(payload)
      : `\uFEFF${buildPlainTextReportContent(payload)}`;

  const mimeType =
    format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';

  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);

  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);

  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1500);

  return filename;
}
