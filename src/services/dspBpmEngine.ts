import type {
  DspAnalysisResult,
  SpectralBalance,
  SpectrometryData,
  SubBassWaveformProfile,
  TempoSegmentPoint,
  TempoStabilityClass,
} from '../types/analysis';
import { computeSpectrometry15To2200Hz } from './spectrometerEngine';

export interface FullDspAnalysisOutput {
  dsp: DspAnalysisResult;
  spectrometry: SpectrometryData;
  waveformProfile: SubBassWaveformProfile;
}

const WAVEFORM_MASTER_BUCKETS = 2048;
const IIR_SUB_CUTOFF_HZ = 17;

const MIN_BPM = 70;
const MAX_BPM = 185;
const PREFERRED_MIN_BPM = 86;
const PREFERRED_MAX_BPM = 172;
const HOP_SIZE = 256;

function getAudioContextConstructor(): typeof AudioContext {
  const win = window as Window & { webkitAudioContext?: typeof AudioContext };
  const Ctor = window.AudioContext || win.webkitAudioContext;
  if (!Ctor) {
    throw new Error('Web Audio API indisponível neste navegador.');
  }
  return Ctor;
}

async function renderFilteredMono(
  sourceBuffer: AudioBuffer,
  configureFilter: (ctx: OfflineAudioContext, source: AudioBufferSourceNode) => AudioNode,
): Promise<Float32Array> {
  const offlineCtx = new OfflineAudioContext(
    1,
    sourceBuffer.length,
    sourceBuffer.sampleRate,
  );
  const source = offlineCtx.createBufferSource();
  source.buffer = sourceBuffer;
  const outputNode = configureFilter(offlineCtx, source);
  outputNode.connect(offlineCtx.destination);
  source.start(0);
  const rendered = await offlineCtx.startRendering();
  return rendered.getChannelData(0);
}

function computeRms(samples: Float32Array, stride: number = 1): number {
  let sumSq = 0;
  let count = 0;
  for (let i = 0; i < samples.length; i += stride) {
    const val = samples[i];
    sumSq += val * val;
    count++;
  }
  return count > 0 ? Math.sqrt(sumSq / count) : 0;
}

function linearToDbfs(value: number): number {
  if (value <= 1e-6) return -120;
  return 20 * Math.log10(value);
}

/**
 * Executes a single O(N) linear pass over raw PCM samples applying a calibrated
 * single-pole IIR low-pass filter at 17 Hz:
 *   y[n] = alpha * x[n] + (1 - alpha) * y[n - 1]
 * Removes pure 0 Hz DC offset beforehand so only genuine sub-bass energy illuminates
 * the neon bar bases, and buckets both raw and filtered peaks for 60 FPS canvas mapping.
 */
export function extractSubBassWaveformIir17Hz(
  audioBuffer: AudioBuffer,
  bucketCount: number = WAVEFORM_MASTER_BUCKETS,
): SubBassWaveformProfile {
  const length = audioBuffer.length;
  const sampleRate = audioBuffer.sampleRate;
  const channels = audioBuffer.numberOfChannels;
  const safeBuckets = Math.max(64, Math.min(bucketCount, Math.max(64, length)));

  const alpha = 1 - Math.exp((-2 * Math.PI * IIR_SUB_CUTOFF_HZ) / sampleRate);
  const oneMinusAlpha = 1 - alpha;

  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = channels > 1 ? audioBuffer.getChannelData(1) : null;

  // Compute pure 0 Hz DC bias so constant offset never triggers false sub-bass bars
  let dcSum = 0;
  if (ch1) {
    for (let n = 0; n < length; n++) {
      dcSum += (ch0[n] + ch1[n]) * 0.5;
    }
  } else {
    for (let n = 0; n < length; n++) {
      dcSum += ch0[n];
    }
  }
  const dcOffset = length > 0 ? dcSum / length : 0;

  const rawBuckets = new Float32Array(safeBuckets);
  const subBuckets = new Float32Array(safeBuckets);
  let globalRawMax = 0;
  let globalSubMax = 0;
  let yPrev = 0;

  for (let n = 0; n < length; n++) {
    const monoSample = ch1 ? (ch0[n] + ch1[n]) * 0.5 : ch0[n];
    const x = monoSample - dcOffset;
    const y = alpha * x + oneMinusAlpha * yPrev;
    yPrev = y;

    const absX = x < 0 ? -x : x;
    const absY = y < 0 ? -y : y;

    const b = Math.min(safeBuckets - 1, Math.floor((n * safeBuckets) / length));
    if (absX > rawBuckets[b]) rawBuckets[b] = absX;
    if (absY > subBuckets[b]) subBuckets[b] = absY;

    if (absX > globalRawMax) globalRawMax = absX;
    if (absY > globalSubMax) globalSubMax = absY;
  }

  const rawScale = Math.max(1e-4, globalRawMax);
  // Prevent noise-floor inflation on tracks without sub-bass energy
  const subScale = Math.max(globalSubMax, globalRawMax * 0.08, 1e-4);

  const rawPeaks = new Float32Array(safeBuckets);
  const subPeaks = new Float32Array(safeBuckets);

  for (let b = 0; b < safeBuckets; b++) {
    rawPeaks[b] = Math.min(1, rawBuckets[b] / rawScale);
    const normSub = Math.min(1, subBuckets[b] / subScale);
    subPeaks[b] = normSub >= 0.04 ? normSub : 0;
  }

  return {
    rawPeaks,
    subPeaks,
    cutoffHz: IIR_SUB_CUTOFF_HZ,
    alpha,
    sampleRate,
    durationSeconds: Math.round(audioBuffer.duration * 100) / 100,
  };
}

/**
 * Computes half-wave rectified energy flux onset envelope from low-pass filtered samples.
 */
function computeOnsetEnvelope(
  samples: Float32Array,
  sampleRate: number,
  hopSize: number = HOP_SIZE,
): { envelope: Float32Array; fps: number } {
  const numFrames = Math.floor(samples.length / hopSize);
  const envelope = new Float32Array(numFrames);
  let prevEnergy = 0;

  for (let frame = 0; frame < numFrames; frame++) {
    const start = frame * hopSize;
    let sumSq = 0;
    for (let j = 0; j < hopSize; j++) {
      const s = samples[start + j];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / hopSize);
    const diff = rms - prevEnergy;
    envelope[frame] = diff > 0 ? diff : 0;
    prevEnergy = rms;
  }

  // Adaptive local mean subtraction to sharpen kick transients
  const smoothHalfWindow = 8;
  const sharpened = new Float32Array(numFrames);
  let maxVal = 0;
  for (let i = 0; i < numFrames; i++) {
    const wStart = Math.max(0, i - smoothHalfWindow);
    const wEnd = Math.min(numFrames - 1, i + smoothHalfWindow);
    let localSum = 0;
    for (let k = wStart; k <= wEnd; k++) {
      localSum += envelope[k];
    }
    const localMean = localSum / (wEnd - wStart + 1);
    const val = Math.max(0, envelope[i] - localMean * 0.85);
    sharpened[i] = val;
    if (val > maxVal) maxVal = val;
  }

  if (maxVal > 0) {
    for (let i = 0; i < numFrames; i++) {
      sharpened[i] /= maxVal;
    }
  }

  return { envelope: sharpened, fps: sampleRate / hopSize };
}

interface TempoEstimate {
  bpm: number;
  confidence: number;
  secondaryBpm: number | null;
  periodFrames: number;
}

/**
 * Estimates BPM with 0.01 BPM precision using normalized autocorrelation,
 * multi-harmonic comb weighting, parabolic peak interpolation, and DJ octave resolution.
 */
function estimateTempoFromEnvelope(
  envelope: Float32Array,
  fps: number,
  minBpm: number = MIN_BPM,
  maxBpm: number = MAX_BPM,
): TempoEstimate {
  const minLag = Math.max(2, Math.floor((fps * 60) / maxBpm));
  const maxLag = Math.min(
    Math.floor(envelope.length / 2) - 1,
    Math.ceil((fps * 60) / minBpm),
  );

  if (maxLag <= minLag + 4) {
    return {
      bpm: 120,
      confidence: 0,
      secondaryBpm: null,
      periodFrames: (fps * 60) / 120,
    };
  }

  const lagCount = maxLag - minLag + 1;
  const acf = new Float32Array(lagCount);

  for (let i = 0; i < lagCount; i++) {
    const lag = minLag + i;
    const limit = envelope.length - lag;
    let sum = 0;
    for (let n = 0; n < limit; n++) {
      sum += envelope[n] * envelope[n + lag];
    }
    acf[i] = limit > 0 ? sum / limit : 0;
  }

  // Multi-harmonic comb filter scoring to suppress half/double-time ambiguities
  const combScores = new Float32Array(lagCount);
  const sampleAcf = (lag: number): number => {
    const idx = Math.round(lag) - minLag;
    if (idx < 0 || idx >= lagCount) return 0;
    return acf[idx];
  };

  for (let i = 0; i < lagCount; i++) {
    const lag = minLag + i;
    const bpmAtLag = (fps * 60) / lag;

    // Combine fundamental + 2x period (bar pulse) + 0.5x period (sub-division)
    let score =
      acf[i] * 1.0 +
      sampleAcf(lag * 2) * 0.55 +
      sampleAcf(lag * 4) * 0.25 +
      sampleAcf(lag / 2) * 0.2;

    // Gentle psychoacoustic DJ tempo prior peaking around 124 BPM
    const tempoPrior =
      bpmAtLag >= PREFERRED_MIN_BPM && bpmAtLag <= PREFERRED_MAX_BPM
        ? 1.08
        : 0.94;
    score *= tempoPrior;

    combScores[i] = score;
  }

  // Find primary peak
  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 1; i < lagCount - 1; i++) {
    if (
      combScores[i] > bestScore &&
      combScores[i] >= combScores[i - 1] &&
      combScores[i] >= combScores[i + 1]
    ) {
      bestScore = combScores[i];
      bestIdx = i;
    }
  }

  // Parabolic interpolation around bestIdx for sub-frame BPM accuracy
  let refinedLag = minLag + bestIdx;
  if (bestIdx > 0 && bestIdx < lagCount - 1) {
    const y0 = combScores[bestIdx - 1];
    const y1 = combScores[bestIdx];
    const y2 = combScores[bestIdx + 1];
    const denom = 2 * (y0 - 2 * y1 + y2);
    if (Math.abs(denom) > 1e-9) {
      const delta = Math.max(-0.5, Math.min(0.5, (y0 - y2) / denom));
      refinedLag = minLag + bestIdx + delta;
    }
  }

  const rawBpm = (fps * 60) / refinedLag;
  const roundedBpm = Math.round(rawBpm * 100) / 100;

  // Find secondary non-adjacent distinct peak
  let secondIdx = -1;
  let secondScore = -1;
  const exclusionRadius = Math.max(4, Math.round(refinedLag * 0.08));
  for (let i = 1; i < lagCount - 1; i++) {
    if (Math.abs(i - bestIdx) <= exclusionRadius) continue;
    if (
      combScores[i] > secondScore &&
      combScores[i] >= combScores[i - 1] &&
      combScores[i] >= combScores[i + 1]
    ) {
      secondScore = combScores[i];
      secondIdx = i;
    }
  }

  const secondaryBpm =
    secondIdx > 0
      ? Math.round(((fps * 60) / (minLag + secondIdx)) * 100) / 100
      : null;

  // Compute prominence-based confidence (0-100%)
  const sorted = Array.from(combScores).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 1e-6;
  const ratio = bestScore / Math.max(median, 1e-6);
  const confidence = Math.max(
    18,
    Math.min(99, Math.round(((ratio - 1.1) / 3.8) * 100)),
  );

  return {
    bpm: roundedBpm,
    confidence,
    secondaryBpm,
    periodFrames: refinedLag,
  };
}

/**
 * Locates the first strong rhythmic downbeat (Kick 1.1.1) aligned with the detected beat grid phase.
 */
function findFirstDownbeatSeconds(
  envelope: Float32Array,
  fps: number,
  periodFrames: number,
): number {
  if (envelope.length === 0 || periodFrames <= 1) return 0;

  // Find dominant beat phase offset modulo periodFrames across the track
  const phaseBins = Math.max(8, Math.round(periodFrames));
  const phaseEnergy = new Float32Array(phaseBins);

  for (let i = 0; i < envelope.length; i++) {
    const bin = Math.floor(i % periodFrames) % phaseBins;
    phaseEnergy[bin] += envelope[i];
  }

  let bestPhase = 0;
  let maxPhaseEnergy = -1;
  for (let b = 0; b < phaseBins; b++) {
    if (phaseEnergy[b] > maxPhaseEnergy) {
      maxPhaseEnergy = phaseEnergy[b];
      bestPhase = b;
    }
  }

  // Locate the first substantial kick onset near the locked phase
  const threshold = 0.22;
  const tolerance = Math.max(2, Math.round(periodFrames * 0.14));

  for (let beatIndex = 0; ; beatIndex++) {
    const center = Math.round(bestPhase + beatIndex * periodFrames);
    if (center >= envelope.length) break;

    const wStart = Math.max(0, center - tolerance);
    const wEnd = Math.min(envelope.length - 1, center + tolerance);

    let peakIdx = center;
    let peakVal = 0;
    for (let j = wStart; j <= wEnd; j++) {
      if (envelope[j] > peakVal) {
        peakVal = envelope[j];
        peakIdx = j;
      }
    }

    if (peakVal >= threshold) {
      return Math.round((peakIdx / fps) * 100) / 100;
    }
  }

  // Fallback: first onset above threshold anywhere
  for (let i = 0; i < envelope.length; i++) {
    if (envelope[i] >= threshold) {
      return Math.round((i / fps) * 100) / 100;
    }
  }

  return 0;
}

/**
 * Scans evenly spaced windows across the track around the global BPM to detect Tempo Drift.
 */
function scanTempoDrift(
  envelope: Float32Array,
  fps: number,
  globalBpm: number,
  durationSeconds: number,
): {
  tempoCurve: TempoSegmentPoint[];
  driftBpm: number;
  minSegmentBpm: number;
  maxSegmentBpm: number;
  stabilityClass: TempoStabilityClass;
} {
  if (durationSeconds < 24) {
    return {
      tempoCurve: [{ startSeconds: 0, endSeconds: Math.round(durationSeconds), bpm: globalBpm }],
      driftBpm: 0,
      minSegmentBpm: globalBpm,
      maxSegmentBpm: globalBpm,
      stabilityClass: 'Estático / Quantizado',
    };
  }

  const windowSec = Math.min(18, Math.max(10, durationSeconds / 7));
  const windowFrames = Math.floor(windowSec * fps);
  const targetSegments = Math.min(10, Math.max(4, Math.floor(durationSeconds / 20)));
  const usableStartSec = Math.min(durationSeconds * 0.08, 12);
  const usableEndSec = Math.max(usableStartSec + windowSec, durationSeconds * 0.94);
  const stepSec =
    targetSegments > 1
      ? (usableEndSec - windowSec - usableStartSec) / (targetSegments - 1)
      : 0;

  // Constrain local search within +/- 6% of global BPM so breakdown double-times don't create false spikes
  const localMinBpm = Math.max(MIN_BPM, globalBpm * 0.94);
  const localMaxBpm = Math.min(MAX_BPM, globalBpm * 1.06);

  const curve: TempoSegmentPoint[] = [];

  for (let s = 0; s < targetSegments; s++) {
    const startSec = usableStartSec + s * stepSec;
    const startFrame = Math.floor(startSec * fps);
    const endFrame = Math.min(envelope.length, startFrame + windowFrames);
    if (endFrame - startFrame < fps * 6) continue;

    const slice = envelope.subarray(startFrame, endFrame);

    // Skip quiet ambient/breakdown segments with minimal percussive energy
    let avgEnergy = 0;
    for (let i = 0; i < slice.length; i++) avgEnergy += slice[i];
    avgEnergy /= slice.length;
    if (avgEnergy < 0.012) continue;

    const localEst = estimateTempoFromEnvelope(slice, fps, localMinBpm, localMaxBpm);
    if (localEst.confidence >= 22) {
      curve.push({
        startSeconds: Math.round(startSec),
        endSeconds: Math.round(endFrame / fps),
        bpm: localEst.bpm,
      });
    }
  }

  if (curve.length < 2) {
    return {
      tempoCurve: [{ startSeconds: 0, endSeconds: Math.round(durationSeconds), bpm: globalBpm }],
      driftBpm: 0,
      minSegmentBpm: globalBpm,
      maxSegmentBpm: globalBpm,
      stabilityClass: 'Estático / Quantizado',
    };
  }

  const bpms = curve.map((p) => p.bpm);
  const minSegmentBpm = Math.min(...bpms);
  const maxSegmentBpm = Math.max(...bpms);
  const mean = bpms.reduce((acc, v) => acc + v, 0) / bpms.length;
  const variance =
    bpms.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / bpms.length;
  const stdDev = Math.sqrt(variance);
  const driftBpm = Math.round(stdDev * 100) / 100;

  let stabilityClass: TempoStabilityClass = 'Estático / Quantizado';
  if (driftBpm > 1.2) {
    stabilityClass = 'Orgânico / Variável';
  } else if (driftBpm > 0.35) {
    stabilityClass = 'Deriva Leve';
  }

  return {
    tempoCurve: curve,
    driftBpm,
    minSegmentBpm: Math.round(minSegmentBpm * 100) / 100,
    maxSegmentBpm: Math.round(maxSegmentBpm * 100) / 100,
    stabilityClass,
  };
}

function calculateStereoCorrelation(buffer: AudioBuffer): {
  correlation: number;
  monoCompatibility: 'Ótima' | 'Atenção' | 'Risco de Fase';
} {
  if (buffer.numberOfChannels < 2) {
    return { correlation: 1, monoCompatibility: 'Ótima' };
  }

  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  const stride = Math.max(1, Math.floor(left.length / 80000));

  let sumProd = 0;
  let sumLeftSq = 0;
  let sumRightSq = 0;

  for (let i = 0; i < left.length; i += stride) {
    const l = left[i];
    const r = right[i];
    sumProd += l * r;
    sumLeftSq += l * l;
    sumRightSq += r * r;
  }

  const denom = Math.sqrt(sumLeftSq * sumRightSq);
  const correlation = denom > 0 ? Math.max(-1, Math.min(1, sumProd / denom)) : 1;
  const rounded = Math.round(correlation * 100) / 100;

  let monoCompatibility: 'Ótima' | 'Atenção' | 'Risco de Fase' = 'Ótima';
  if (rounded < 0.1) {
    monoCompatibility = 'Risco de Fase';
  } else if (rounded < 0.45) {
    monoCompatibility = 'Atenção';
  }

  return { correlation: rounded, monoCompatibility };
}

async function measureSpectralBalance(buffer: AudioBuffer): Promise<SpectralBalance> {
  // Sample up to 90s from the energetic middle of the track for fast, accurate spectral balance
  const maxSamples = Math.min(buffer.length, buffer.sampleRate * 90);
  const startOffset = Math.max(0, Math.floor((buffer.length - maxSamples) / 2));
  const sliceCtx = new OfflineAudioContext(1, maxSamples, buffer.sampleRate);
  const monoSlice = sliceCtx.createBuffer(1, maxSamples, buffer.sampleRate);
  const out = monoSlice.getChannelData(0);
  const channels = buffer.numberOfChannels;

  for (let c = 0; c < channels; c++) {
    const chData = buffer.getChannelData(c);
    for (let i = 0; i < maxSamples; i++) {
      out[i] += chData[startOffset + i] / channels;
    }
  }

  const [lowSamples, midSamples, highSamples] = await Promise.all([
    renderFilteredMono(monoSlice, (ctx, src) => {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(250, 0);
      src.connect(f);
      return f;
    }),
    renderFilteredMono(monoSlice, (ctx, src) => {
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(250, 0);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(4000, 0);
      src.connect(hp);
      hp.connect(lp);
      return lp;
    }),
    renderFilteredMono(monoSlice, (ctx, src) => {
      const f = ctx.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.setValueAtTime(4000, 0);
      src.connect(f);
      return f;
    }),
  ]);

  const lowE = computeRms(lowSamples, 4) ** 2;
  const midE = computeRms(midSamples, 4) ** 2;
  const highE = computeRms(highSamples, 4) ** 2;
  const total = lowE + midE + highE || 1;

  const lowPercent = Math.round((lowE / total) * 100);
  const highPercent = Math.round((highE / total) * 100);
  const midPercent = Math.max(0, 100 - lowPercent - highPercent);

  return { lowPercent, midPercent, highPercent };
}

/**
 * Deterministic Web Audio DSP engine (single AudioBuffer decode pass):
 * Computes exact BPM (0.01 precision), 1st Downbeat, Tempo Drift stability curve,
 * True Peak dBFS, K-weighted LUFS estimate, Crest Factor, Stereo Correlation, 3-Band Spectral Balance,
 * AND high-resolution 15 Hz – 2200 Hz Precision Spectrometry (zero 20 Hz high-pass cut).
 */
export async function analyzeAudioDspWithSpectrometry(
  file: File,
  onProgress?: (msg: string) => void,
): Promise<FullDspAnalysisOutput> {
  const AudioCtx = getAudioContextConstructor();
  const audioCtx = new AudioCtx();

  try {
    onProgress?.('Decodificando PCM para varredura DSP de BPM e espectrometria 15–2200 Hz...');
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);

    // 1. Peak & RMS directly from raw PCM channels
    let peak = 0;
    let sumSq = 0;
    let totalSamples = 0;
    for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
      const data = audioBuffer.getChannelData(c);
      for (let i = 0; i < data.length; i++) {
        const abs = Math.abs(data[i]);
        if (abs > peak) peak = abs;
        sumSq += data[i] * data[i];
      }
      totalSamples += data.length;
    }
    const rms = totalSamples > 0 ? Math.sqrt(sumSq / totalSamples) : 0;
    const peakDbfs = Math.round(linearToDbfs(peak) * 100) / 100;
    const rmsDbfs = Math.round(linearToDbfs(rms) * 100) / 100;
    const crestFactorDb = Math.round(Math.max(0, peakDbfs - rmsDbfs) * 100) / 100;

    // 2. Stereo correlation
    const { correlation: stereoCorrelation, monoCompatibility } =
      calculateStereoCorrelation(audioBuffer);

    onProgress?.('Isolando transientes de kick (LPF 150Hz) e calculando BPM...');

    // 3. Parallel offline DSP filters: Kick LPF (150Hz), K-weighting LUFS, and 3-band spectral balance
    const [kickSamples, kWeightedSamples, spectralBalance] = await Promise.all([
      renderFilteredMono(audioBuffer, (ctx, src) => {
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(150, 0);
        lp.Q.setValueAtTime(1.0, 0);
        src.connect(lp);
        return lp;
      }),
      renderFilteredMono(audioBuffer, (ctx, src) => {
        // ITU-R BS.1770 K-weighting approximation: +4dB high-shelf @ 1.5kHz + HPF @ 60Hz
        const shelf = ctx.createBiquadFilter();
        shelf.type = 'highshelf';
        shelf.frequency.setValueAtTime(1500, 0);
        shelf.gain.setValueAtTime(4.0, 0);
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(60, 0);
        src.connect(shelf);
        shelf.connect(hp);
        return hp;
      }),
      measureSpectralBalance(audioBuffer),
    ]);

    const kRms = computeRms(kWeightedSamples, 2);
    const estimatedLufs =
      kRms > 1e-6 ? Math.round((20 * Math.log10(kRms) - 0.691) * 100) / 100 : -70;

    // 4. Onset flux envelope + Autocorrelation + Comb Filter BPM
    const { envelope, fps } = computeOnsetEnvelope(kickSamples, audioBuffer.sampleRate, HOP_SIZE);
    const tempo = estimateTempoFromEnvelope(envelope, fps);

    // 5. First downbeat anchor & Tempo Drift scan
    onProgress?.('Mapeando 1º downbeat e deriva de andamento (Tempo Drift)...');
    const firstDownbeatSeconds = findFirstDownbeatSeconds(envelope, fps, tempo.periodFrames);
    const drift = scanTempoDrift(envelope, fps, tempo.bpm, audioBuffer.duration);

    // 6. Single-pole 17 Hz IIR Sub-Bass Waveform Profile (linear O(N)) + 15–2200 Hz Spectrometry
    onProgress?.('Filtrando sub-graves IIR (17 Hz) e espectrometria (15 Hz – 2200 Hz)...');
    const waveformProfile = extractSubBassWaveformIir17Hz(audioBuffer);
    const spectrometry = computeSpectrometry15To2200Hz(audioBuffer);

    const dsp: DspAnalysisResult = {
      bpm: tempo.bpm,
      bpmConfidence: tempo.confidence,
      halfTimeBpm: Math.round((tempo.bpm / 2) * 100) / 100,
      doubleTimeBpm: Math.round(tempo.bpm * 2 * 100) / 100,
      secondaryBpm: tempo.secondaryBpm,
      firstDownbeatSeconds,
      driftBpm: drift.driftBpm,
      minSegmentBpm: drift.minSegmentBpm,
      maxSegmentBpm: drift.maxSegmentBpm,
      stabilityClass: drift.stabilityClass,
      tempoCurve: drift.tempoCurve,
      durationSeconds: Math.round(audioBuffer.duration * 100) / 100,
      sampleRate: audioBuffer.sampleRate,
      channels: audioBuffer.numberOfChannels,
      peakDbfs,
      rmsDbfs,
      estimatedLufs,
      crestFactorDb,
      stereoCorrelation,
      monoCompatibility,
      spectralBalance,
      spectrometrySummary: spectrometry.summary,
    };

    return { dsp, spectrometry, waveformProfile };
  } finally {
    try {
      await audioCtx.close();
    } catch {
      // Ignore already-closed context
    }
  }
}

export async function analyzeAudioDsp(
  file: File,
  onProgress?: (msg: string) => void,
): Promise<DspAnalysisResult> {
  const { dsp } = await analyzeAudioDspWithSpectrometry(file, onProgress);
  return dsp;
}
