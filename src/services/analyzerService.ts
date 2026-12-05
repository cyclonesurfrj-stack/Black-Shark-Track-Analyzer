import type {
  ClubReadinessData,
  DspAnalysisResult,
  RekordboxData,
  TrackAnalysisBundle,
  TrackIdentity,
  TrackSection,
} from '../types/analysis';
import type { AudioMetadata } from './metadataParser';

export type {
  ClubReadinessData,
  DspAnalysisResult,
  RekordboxData,
  TrackAnalysisBundle,
  TrackIdentity,
  TrackSection,
};

/**
 * Sends the audio file once via multipart/form-data together with deterministic DSP metrics
 * and lightweight local audio tags to the server-side analytical pipeline.
 */
export async function analyzeTrackMultiModel(
  file: File,
  dsp: DspAnalysisResult | null,
  metadata: AudioMetadata | null,
  onProgress: (msg: string) => void,
): Promise<TrackAnalysisBundle> {
  onProgress('Enviando áudio via Files API para pipeline multi-modelo...');

  const formData = new FormData();
  formData.append('audio', file, file.name);
  if (dsp) {
    formData.append('dsp', JSON.stringify(dsp));
  }
  if (metadata) {
    formData.append(
      'metadata',
      JSON.stringify({ ...metadata, coverArtDataUrl: undefined }),
    );
  }

  let response: Response;
  try {
    response = await fetch('/api/analyze', {
      method: 'POST',
      body: formData,
    });
  } catch (err) {
    throw new Error(
      'Falha de conexão com o servidor analítico. Verifique sua rede e tente novamente.',
      { cause: err },
    );
  }

  onProgress('Consolidando raciocínio XHIGH, Decisions API e Grounding...');

  const rawText = await response.text();
  let parsed: unknown;
  try {
    parsed = rawText ? (JSON.parse(rawText) as unknown) : null;
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const serverErr =
      parsed &&
      typeof parsed === 'object' &&
      'error' in parsed &&
      typeof (parsed as { error: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `Erro HTTP ${response.status} ao analisar a faixa.`;
    throw new Error(serverErr);
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Resposta inválida recebida do servidor analítico.');
  }

  return parsed as TrackAnalysisBundle;
}
