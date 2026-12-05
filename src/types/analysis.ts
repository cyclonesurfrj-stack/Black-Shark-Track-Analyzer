import type { AudioMetadata } from '../services/metadataParser';

export interface TempoSegmentPoint {
  startSeconds: number;
  endSeconds: number;
  bpm: number;
}

export type TempoStabilityClass =
  | 'Estático / Quantizado'
  | 'Deriva Leve'
  | 'Orgânico / Variável';

export interface SpectralBalance {
  lowPercent: number;
  midPercent: number;
  highPercent: number;
}

export interface SeparatedSpectralBand {
  id: string;
  label: string;
  shortLabel: string;
  minHz: number;
  maxHz: number;
  rmsDbfs: number;
  peakDbfs: number;
  dominantHz: number;
  dominantNote: string;
  energyPercent: number;
  color: string;
}

export interface InfraSubProbe {
  targetHz: number;
  measuredHz: number;
  note: string;
  avgDbfs: number;
  peakDbfs: number;
  active: boolean;
}

export interface DominantSpectralPeak {
  hz: number;
  note: string;
  peakDbfs: number;
  avgDbfs: number;
  bandId: string;
  bandLabel: string;
}

export interface SpectrometrySummary {
  minHz: number;
  maxHz: number;
  binResolutionHz: number;
  fftSize: number;
  highPassCutApplied: boolean;
  infraSub15To20PeakDbfs: number;
  infraSub15To20RmsDbfs: number;
  probe15HzPeakDbfs: number;
  probe17HzPeakDbfs: number;
  separatedBands: SeparatedSpectralBand[];
  infraSubProbes: InfraSubProbe[];
  dominantPeaks: DominantSpectralPeak[];
}

export interface EnergyTimelinePoint {
  frameIndex: number;
  timeSeconds: number;
  timeLabel: string;
  energyFull: number;
  energyFullDb: number;
  infraSub: number;
  infraSubDb: number;
  sub: number;
  subDb: number;
  bassKick: number;
  bassKickDb: number;
  mids: number;
  midsDb: number;
  dominantHz: number;
  dominantNote: string;
}

export interface SpectrometryData {
  summary: SpectrometrySummary;
  sampleRateOriginal: number;
  sampleRateSub: number;
  durationSeconds: number;
  /** Ultra-fine FFT bin frequencies strictly in [15 Hz, 2200 Hz] */
  binFreqs: Float32Array;
  /** RMS average magnitude in dBFS per bin */
  binAvgDb: Float32Array;
  /** Peak hold magnitude in dBFS per bin */
  binPeakDb: Float32Array;
  /** Time-synchronized 2D spectrogram matrix (numTimeFrames * numChannels) quantized to 0..255 (-96..0 dBFS) */
  numTimeFrames: number;
  numChannels: number;
  channelFreqs: Float32Array;
  spectrogramMatrix: Uint8Array;
  /** Chronological Frequency & Hertz Energy Level time-series aligned with track duration */
  energyTimeline: EnergyTimelinePoint[];
}

export interface PlaybackSyncState {
  currentTime: number;
  duration: number;
  isPlaying: boolean;
}

export interface SubBassWaveformProfile {
  /** Normalized 0..1 peak envelope of the full-bandwidth signal */
  rawPeaks: Float32Array;
  /** Normalized 0..1 peak envelope of the 17 Hz single-pole IIR low-pass signal */
  subPeaks: Float32Array;
  /** Calibrated single-pole IIR cutoff frequency in Hz (17 Hz) */
  cutoffHz: number;
  /** Exact single-pole coefficient alpha = 1 - exp(-2 * pi * fc / fs) */
  alpha: number;
  sampleRate: number;
  durationSeconds: number;
}

export interface DspAnalysisResult {
  bpm: number;
  bpmConfidence: number;
  halfTimeBpm: number;
  doubleTimeBpm: number;
  secondaryBpm: number | null;
  firstDownbeatSeconds: number;
  driftBpm: number;
  minSegmentBpm: number;
  maxSegmentBpm: number;
  stabilityClass: TempoStabilityClass;
  tempoCurve: TempoSegmentPoint[];
  durationSeconds: number;
  sampleRate: number;
  channels: number;
  peakDbfs: number;
  rmsDbfs: number;
  estimatedLufs: number;
  crestFactorDb: number;
  stereoCorrelation: number;
  monoCompatibility: 'Ótima' | 'Atenção' | 'Risco de Fase';
  spectralBalance: SpectralBalance;
  spectrometrySummary?: SpectrometrySummary;
}

export interface TrackSection {
  section: string;
  start_time_seconds: number;
  end_time_seconds: number;
}

export interface RekordboxData {
  bpm: number;
  bpm_confidence: 'Alta' | 'Média' | 'Baixa';
  camelot_key: string;
  key_confidence: 'Alta' | 'Média' | 'Baixa';
  genre: string;
  genre_confidence: 'Alta' | 'Média' | 'Baixa';
  genre_details: string;
  energy_rating: number;
  comments: string;
}

export interface ClubReadinessData {
  level: 'Alta' | 'Média' | 'Baixa';
  justification: string;
}

export interface TrackIdentity {
  title: string;
  artist: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface GroundingIntel {
  summary: string;
  sources: GroundingSource[];
}

export interface DecisionMetricScore {
  score: number;
  maxScore: number;
  normalizedPercent: number;
  confidencePercent: number;
  topLabel: string;
}

export interface DecisionBooleanRisk {
  probabilityPercent: number;
  confidencePercent: number;
  highRisk: boolean;
}

export interface DecisionSetSlot {
  slot: 'warmup' | 'builder' | 'peak_time' | 'closing' | 'afterhours';
  slotLabel: string;
  confidencePercent: number;
  probabilities: Array<{
    key: string;
    label: string;
    percent: number;
  }>;
}

export interface DecisionsAssessment {
  clubReadiness: DecisionMetricScore;
  lowEndTranslation: DecisionMetricScore;
  mixInCleanliness: DecisionMetricScore;
  vocalClashRisk: DecisionBooleanRisk;
  setSlot: DecisionSetSlot;
}

export interface AnalysisWarning {
  module: string;
  message: string;
}

export interface TrackAnalysisBundle {
  structure: TrackSection[];
  rekordbox: RekordboxData | null;
  clubReadiness: ClubReadinessData | null;
  trackIdentity: TrackIdentity | null;
  trackReview: string | null;
  soundDesign: string | null;
  mixMaster: string | null;
  decisions: DecisionsAssessment | null;
  grounding: GroundingIntel | null;
  warnings: AnalysisWarning[];
  engineMeta: {
    primaryModel: string;
    decisionsModel: string;
    thinkingLevel: string;
    usedFilesApi: boolean;
  };
}

export interface AnalyzeRequestMetadata {
  audioMetadata?: AudioMetadata | null;
  dsp?: DspAnalysisResult | null;
}
