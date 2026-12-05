import type {
  DominantSpectralPeak,
  EnergyTimelinePoint,
  InfraSubProbe,
  SeparatedSpectralBand,
  SpectrometryData,
  SpectrometrySummary,
} from '../types/analysis';

export const SPECTROMETER_MIN_HZ = 15;
export const SPECTROMETER_MAX_HZ = 2200;
const DB_FLOOR = -96;
const HIGH_RES_FFT_SIZE = 16384;
const STFT_FFT_SIZE = 8192;
const STFT_CHANNELS = 240;
const MAX_STFT_FRAMES = 240;
const ANTI_ALIAS_CUTOFF_HZ = 2500;

// 8th-order Butterworth cascade Q factors (4 second-order low-pass sections)
// Ensures 0.00 dB flatness down to 15 Hz (NO high-pass cut!) and >43 dB aliasing rejection.
const BUTTERWORTH_8TH_QS = [0.50979558, 0.60134489, 0.89997622, 2.56291545];

interface BandDefinition {
  id: string;
  label: string;
  shortLabel: string;
  minHz: number;
  maxHz: number;
  color: string;
}

export const SEPARATED_BAND_DEFINITIONS: BandDefinition[] = [
  { id: 'infra-sub', label: 'Infra-Sub', shortLabel: '15–20 Hz', minHz: 15, maxHz: 20, color: '#ef4444' },
  { id: 'deep-sub', label: 'Sub Profundo', shortLabel: '20–32 Hz', minHz: 20, maxHz: 32, color: '#f97316' },
  { id: 'sub-fund', label: 'Sub Fundamental', shortLabel: '32–50 Hz', minHz: 32, maxHz: 50, color: '#f59e0b' },
  { id: 'sub-kick', label: 'Sub / Kick Low', shortLabel: '50–80 Hz', minHz: 50, maxHz: 80, color: '#eab308' },
  { id: 'kick-punch', label: 'Kick Punch', shortLabel: '80–120 Hz', minHz: 80, maxHz: 120, color: '#c9813a' },
  { id: 'upper-bass', label: 'Upper Bass', shortLabel: '120–180 Hz', minHz: 120, maxHz: 180, color: '#84cc16' },
  { id: 'warmth', label: 'Warmth / Corpo', shortLabel: '180–280 Hz', minHz: 180, maxHz: 280, color: '#22c55e' },
  { id: 'low-mid', label: 'Low-Mid / Lama', shortLabel: '280–450 Hz', minHz: 280, maxHz: 450, color: '#14b8a6' },
  { id: 'mid-fund', label: 'Mid Fundamental', shortLabel: '450–700 Hz', minHz: 450, maxHz: 700, color: '#06b6d4' },
  { id: 'mid-core', label: 'Mid Central', shortLabel: '700–1050 Hz', minHz: 700, maxHz: 1050, color: '#0ea5e9' },
  { id: 'mid-pres', label: 'Mid Presença', shortLabel: '1050–1550 Hz', minHz: 1050, maxHz: 1550, color: '#3b82f6' },
  { id: 'mid-high', label: 'Mid-Alto / Ataque', shortLabel: '1550–2200 Hz', minHz: 1550, maxHz: 2200, color: '#a855f7' },
];

const INFRA_PROBE_TARGETS_HZ = [15, 16, 17, 18, 19, 20, 22, 25, 28, 30];

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/**
 * Converts a frequency in Hz (down to 15 Hz, e.g. B-1 / C0 / C#0) into musical note + cents.
 */
export function freqToMusicalNote(hz: number): string {
  if (!Number.isFinite(hz) || hz <= 0) return '—';
  const midiFloat = 69 + 12 * Math.log2(hz / 440);
  const midiNearest = Math.round(midiFloat);
  const cents = Math.round((midiFloat - midiNearest) * 100);
  const noteIdx = ((midiNearest % 12) + 12) % 12;
  const octave = Math.floor(midiNearest / 12) - 1;
  const centsStr = cents === 0 ? '' : cents > 0 ? ` +${cents}¢` : ` ${cents}¢`;
  return `${NOTE_NAMES[noteIdx]}${octave}${centsStr}`;
}

function clampDb(db: number): number {
  if (!Number.isFinite(db)) return DB_FLOOR;
  return Math.max(DB_FLOOR, Math.min(0, db));
}

function linearToDb(mag: number): number {
  if (mag <= 1e-6) return DB_FLOOR;
  return clampDb(20 * Math.log10(mag));
}

function dbToUint8(db: number): number {
  const clamped = clampDb(db);
  return Math.round(((clamped - DB_FLOOR) / -DB_FLOOR) * 255);
}

export function uint8ToDb(val: number): number {
  return DB_FLOOR + (val / 255) * -DB_FLOOR;
}

function formatTimelineClock(seconds: number): string {
  const clamped = Math.max(0, Math.round(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Maps physical dBFS trajectories into a calibrated 0..100 Energy Level scale
 * while preventing low-level noise floors from being falsely normalized to 100.
 */
export function calibrateDbSeriesToEnergy(
  dbValues: Float32Array,
  dynamicSpanDb: number = 46,
): Float32Array {
  let maxDb = DB_FLOOR;
  for (let i = 0; i < dbValues.length; i++) {
    if (dbValues[i] > maxDb) maxDb = dbValues[i];
  }
  const ceilingDb = Math.max(-36, maxDb);
  const floorDb = Math.max(-88, ceilingDb - dynamicSpanDb);
  const span = Math.max(1, ceilingDb - floorDb);

  const out = new Float32Array(dbValues.length);
  for (let i = 0; i < dbValues.length; i++) {
    const norm = Math.max(0, Math.min(1, (dbValues[i] - floorDb) / span));
    out[i] = Math.round(Math.pow(norm, 1.08) * 1000) / 10;
  }
  return out;
}

/**
 * Applies a single 2nd-order low-pass biquad filter in-place on a mono signal.
 * Strictly low-pass only: preserves 0 Hz..2200 Hz with zero sub-20 Hz attenuation.
 */
function applyLowPassBiquadInPlace(
  samples: Float32Array,
  sampleRate: number,
  cutoffHz: number,
  q: number,
): void {
  const omega = (2 * Math.PI * cutoffHz) / sampleRate;
  const sinW = Math.sin(omega);
  const cosW = Math.cos(omega);
  const alpha = sinW / (2 * q);

  const b0 = (1 - cosW) / 2;
  const b1 = 1 - cosW;
  const b2 = (1 - cosW) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW;
  const a2 = 1 - alpha;

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    samples[i] = y0;
  }
}

/**
 * Mixes AudioBuffer to mono, subtracts pure 0 Hz DC offset (never a 20 Hz HPF!),
 * applies 8th-order Butterworth anti-aliasing LPF at 2500 Hz, and decimates to ~6.8–7.3 kHz.
 */
function prepareDecimatedMono(buffer: AudioBuffer): {
  samples: Float32Array;
  sampleRateSub: number;
  antiAliased: boolean;
} {
  const length = buffer.length;
  const channels = buffer.numberOfChannels;
  const mono = new Float32Array(length);

  for (let c = 0; c < channels; c++) {
    const chData = buffer.getChannelData(c);
    const scale = 1 / channels;
    for (let i = 0; i < length; i++) {
      mono[i] += chData[i] * scale;
    }
  }

  // Remove ONLY pure 0 Hz DC offset so 15 Hz, 16 Hz, 17 Hz, 18 Hz, 19 Hz are 100% untouched
  let sum = 0;
  for (let i = 0; i < length; i++) sum += mono[i];
  const dcMean = length > 0 ? sum / length : 0;
  if (Math.abs(dcMean) > 1e-9) {
    for (let i = 0; i < length; i++) mono[i] -= dcMean;
  }

  const decimFactor = Math.max(1, Math.floor(buffer.sampleRate / 6600));
  if (decimFactor <= 1) {
    return { samples: mono, sampleRateSub: buffer.sampleRate, antiAliased: false };
  }

  // 8th-order Butterworth low-pass anti-aliasing filter at 2500 Hz
  for (const q of BUTTERWORTH_8TH_QS) {
    applyLowPassBiquadInPlace(mono, buffer.sampleRate, ANTI_ALIAS_CUTOFF_HZ, q);
  }

  const outLen = Math.floor(length / decimFactor);
  const decimated = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    decimated[i] = mono[i * decimFactor];
  }

  return {
    samples: decimated,
    sampleRateSub: buffer.sampleRate / decimFactor,
    antiAliased: true,
  };
}

/**
 * Analytic passband compensation for 8th-order Butterworth LPF at 2500 Hz
 * so measured amplitude from 15.0 Hz to 2200.0 Hz is flat within ±0.01 dB.
 */
function butterworthCompensationGain(freqHz: number, antiAliased: boolean): number {
  if (!antiAliased || freqHz <= 0) return 1;
  const ratio = freqHz / ANTI_ALIAS_CUTOFF_HZ;
  // 8th-order Butterworth |H(f)| = 1 / sqrt(1 + (f/fc)^16)
  const r2 = ratio * ratio;
  const r4 = r2 * r2;
  const r8 = r4 * r4;
  const r16 = r8 * r8;
  return Math.sqrt(1 + r16);
}

/**
 * Precomputed twiddle/bit-reversal reusable Radix-2 Cooley-Tukey FFT runner.
 */
class Radix2Fft {
  readonly size: number;
  private readonly bitRev: Uint32Array;
  private readonly cosTable: Float32Array;
  private readonly sinTable: Float32Array;
  readonly hannWindow: Float32Array;
  readonly windowCoherentSum: number;

  constructor(size: number) {
    this.size = size;
    this.bitRev = new Uint32Array(size);
    const bits = Math.round(Math.log2(size));
    for (let i = 0; i < size; i++) {
      let x = i;
      let rev = 0;
      for (let b = 0; b < bits; b++) {
        rev = (rev << 1) | (x & 1);
        x >>= 1;
      }
      this.bitRev[i] = rev;
    }

    const half = size >> 1;
    this.cosTable = new Float32Array(half);
    this.sinTable = new Float32Array(half);
    for (let i = 0; i < half; i++) {
      const angle = (-2 * Math.PI * i) / size;
      this.cosTable[i] = Math.cos(angle);
      this.sinTable[i] = Math.sin(angle);
    }

    this.hannWindow = new Float32Array(size);
    let wSum = 0;
    const denom = size - 1;
    for (let n = 0; n < size; n++) {
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / denom));
      this.hannWindow[n] = w;
      wSum += w;
    }
    this.windowCoherentSum = wSum;
  }

  transform(real: Float32Array, imag: Float32Array): void {
    const n = this.size;
    const bitRev = this.bitRev;
    for (let i = 0; i < n; i++) {
      const j = bitRev[i];
      if (j > i) {
        const tr = real[i];
        real[i] = real[j];
        real[j] = tr;
        const ti = imag[i];
        imag[i] = imag[j];
        imag[j] = ti;
      }
    }

    const cosT = this.cosTable;
    const sinT = this.sinTable;

    for (let len = 2; len <= n; len <<= 1) {
      const halfLen = len >> 1;
      const step = n / len;
      for (let i = 0; i < n; i += len) {
        let twIdx = 0;
        for (let j = 0; j < halfLen; j++) {
          const wr = cosT[twIdx];
          const wi = sinT[twIdx];
          twIdx += step;

          const uIdx = i + j;
          const vIdx = uIdx + halfLen;
          const vr = real[vIdx];
          const vi = imag[vIdx];
          const tr = vr * wr - vi * wi;
          const ti = vr * wi + vi * wr;

          real[vIdx] = real[uIdx] - tr;
          imag[vIdx] = imag[uIdx] - ti;
          real[uIdx] += tr;
          imag[uIdx] += ti;
        }
      }
    }
  }
}

function findBandForFreq(hz: number): BandDefinition {
  for (const band of SEPARATED_BAND_DEFINITIONS) {
    if (hz >= band.minHz && hz <= band.maxHz) {
      return band;
    }
  }
  return hz < SPECTROMETER_MIN_HZ
    ? SEPARATED_BAND_DEFINITIONS[0]
    : SEPARATED_BAND_DEFINITIONS[SEPARATED_BAND_DEFINITIONS.length - 1];
}

/**
 * Computes full-precision deterministic Spectrometry strictly covering 15 Hz – 2200 Hz:
 * - Zero 20 Hz high-pass cut (15 Hz, 16 Hz, 17 Hz, 18 Hz, 19 Hz fully preserved)
 * - Sub-0.5 Hz FFT bin resolution (~0.42–0.45 Hz/bin via 16384-pt FFT on anti-aliased decimated PCM)
 * - 12 cleanly separated frequency bands + 15–30 Hz infra-sub probes + top dominant peaks
 * - Time-synchronized 2D STFT spectrogram matrix for live playback and waterfall inspection
 */
export function computeSpectrometry15To2200Hz(audioBuffer: AudioBuffer): SpectrometryData {
  const { samples, sampleRateSub, antiAliased } = prepareDecimatedMono(audioBuffer);
  const durationSeconds = Math.round(audioBuffer.duration * 100) / 100;

  // 1. Ultra-high-resolution global spectrum (N = 16384 -> ~0.42-0.45 Hz/bin!)
  const fftHi = new Radix2Fft(HIGH_RES_FFT_SIZE);
  const binResHz = sampleRateSub / HIGH_RES_FFT_SIZE;
  const startBin = Math.max(1, Math.floor(SPECTROMETER_MIN_HZ / binResHz));
  const endBin = Math.min(
    (HIGH_RES_FFT_SIZE >> 1) - 1,
    Math.ceil(SPECTROMETER_MAX_HZ / binResHz),
  );
  const numBins = Math.max(1, endBin - startBin + 1);

  const binFreqs = new Float32Array(numBins);
  const compGains = new Float32Array(numBins);
  for (let i = 0; i < numBins; i++) {
    const freq = (startBin + i) * binResHz;
    binFreqs[i] = freq;
    compGains[i] = butterworthCompensationGain(freq, antiAliased);
  }

  const powerSum = new Float64Array(numBins);
  const peakLinear = new Float32Array(numBins);

  const realHi = new Float32Array(HIGH_RES_FFT_SIZE);
  const imagHi = new Float32Array(HIGH_RES_FFT_SIZE);
  const hannHi = fftHi.hannWindow;
  const normScaleHi = 2 / fftHi.windowCoherentSum;

  // Choose up to 72 evenly distributed frames spanning the entire track
  const maxStartHi = Math.max(0, samples.length - HIGH_RES_FFT_SIZE);
  const frameCountHi =
    maxStartHi === 0
      ? 1
      : Math.min(72, Math.max(8, Math.ceil(samples.length / (HIGH_RES_FFT_SIZE * 0.5))));

  for (let f = 0; f < frameCountHi; f++) {
    const offset =
      frameCountHi > 1 ? Math.floor((f * maxStartHi) / (frameCountHi - 1)) : 0;

    imagHi.fill(0);
    for (let n = 0; n < HIGH_RES_FFT_SIZE; n++) {
      const idx = offset + n;
      realHi[n] = idx < samples.length ? samples[idx] * hannHi[n] : 0;
    }

    fftHi.transform(realHi, imagHi);

    for (let i = 0; i < numBins; i++) {
      const k = startBin + i;
      const re = realHi[k];
      const im = imagHi[k];
      const mag = Math.sqrt(re * re + im * im) * normScaleHi * compGains[i];
      powerSum[i] += mag * mag;
      if (mag > peakLinear[i]) {
        peakLinear[i] = mag;
      }
    }
  }

  const binAvgDb = new Float32Array(numBins);
  const binPeakDb = new Float32Array(numBins);
  const binAvgLinear = new Float32Array(numBins);

  for (let i = 0; i < numBins; i++) {
    const rmsMag = Math.sqrt(powerSum[i] / frameCountHi);
    binAvgLinear[i] = rmsMag;
    binAvgDb[i] = linearToDb(rmsMag);
    binPeakDb[i] = linearToDb(peakLinear[i]);
  }

  // 2. Compute 12 cleanly separated frequency bands (15 Hz – 2200 Hz)
  const rawBandPowers: number[] = [];
  const bandRawStats = SEPARATED_BAND_DEFINITIONS.map((def) => {
    let bandPowerSum = 0;
    let bandBinCount = 0;
    let bandPeakLin = 0;
    let dominantIdx = 0;
    let bestScore = -1;

    for (let i = 0; i < numBins; i++) {
      const f = binFreqs[i];
      if (f >= def.minHz && f <= def.maxHz) {
        const p = powerSum[i] / frameCountHi;
        bandPowerSum += p;
        bandBinCount++;
        if (peakLinear[i] > bandPeakLin) {
          bandPeakLin = peakLinear[i];
        }
        // Rank dominant frequency inside band by combined RMS + Peak energy
        const score = binAvgLinear[i] * 0.65 + peakLinear[i] * 0.35;
        if (score > bestScore) {
          bestScore = score;
          dominantIdx = i;
        }
      }
    }

    rawBandPowers.push(bandPowerSum);
    // Band RMS dBFS (Parseval sum normalized by Hann ENBW = 1.5)
    const bandRmsLin = bandBinCount > 0 ? Math.sqrt(bandPowerSum / 1.5) : 0;
    const dominantHz = Math.round(binFreqs[dominantIdx] * 10) / 10;

    return {
      def,
      rmsDbfs: Math.round(linearToDb(bandRmsLin) * 10) / 10,
      peakDbfs: Math.round(linearToDb(bandPeakLin) * 10) / 10,
      dominantHz,
      dominantNote: freqToMusicalNote(dominantHz),
    };
  });

  const totalBandPower = rawBandPowers.reduce((acc, v) => acc + v, 0) || 1;
  const separatedBands: SeparatedSpectralBand[] = bandRawStats.map((item, idx) => ({
    id: item.def.id,
    label: item.def.label,
    shortLabel: item.def.shortLabel,
    minHz: item.def.minHz,
    maxHz: item.def.maxHz,
    rmsDbfs: item.rmsDbfs,
    peakDbfs: item.peakDbfs,
    dominantHz: item.dominantHz,
    dominantNote: item.dominantNote,
    energyPercent: Math.round((rawBandPowers[idx] / totalBandPower) * 1000) / 10,
    color: item.def.color,
  }));

  // 3. Dedicated Infra-Sub spot probes (15 Hz, 16 Hz, 17 Hz, 18 Hz, 19 Hz, 20 Hz, ..., 30 Hz)
  const infraSubProbes: InfraSubProbe[] = INFRA_PROBE_TARGETS_HZ.map((targetHz) => {
    const exactFloatIdx = targetHz / binResHz - startBin;
    const nearestIdx = Math.max(0, Math.min(numBins - 1, Math.round(exactFloatIdx)));
    // Take exact bin or tight ±0.5 Hz window peak so narrow tones at 15.0 / 17.0 Hz read accurately
    const lo = Math.max(0, nearestIdx - 1);
    const hi = Math.min(numBins - 1, nearestIdx + 1);
    let bestIdx = nearestIdx;
    let bestPeak = binPeakDb[nearestIdx];
    for (let j = lo; j <= hi; j++) {
      if (Math.abs(binFreqs[j] - targetHz) <= 0.55 && binPeakDb[j] > bestPeak) {
        bestPeak = binPeakDb[j];
        bestIdx = j;
      }
    }
    const avgDb = Math.round(binAvgDb[bestIdx] * 10) / 10;
    const peakDb = Math.round(binPeakDb[bestIdx] * 10) / 10;
    const measuredHz = Math.round(binFreqs[bestIdx] * 100) / 100;

    return {
      targetHz,
      measuredHz,
      note: freqToMusicalNote(targetHz),
      avgDbfs: avgDb,
      peakDbfs: peakDb,
      active: peakDb > -52,
    };
  });

  // 4. Find top 12 distinct dominant spectral peaks (15 Hz – 2200 Hz) with parabolic interpolation
  const candidatePeaks: Array<{ idx: number; score: number }> = [];
  for (let i = 2; i < numBins - 2; i++) {
    const cur = binPeakDb[i];
    if (cur < -58) continue;
    if (
      cur >= binPeakDb[i - 1] &&
      cur >= binPeakDb[i + 1] &&
      cur >= binPeakDb[i - 2] &&
      cur >= binPeakDb[i + 2]
    ) {
      // Combine peak + sustained RMS prominence
      const score = cur * 0.65 + binAvgDb[i] * 0.35;
      candidatePeaks.push({ idx: i, score });
    }
  }
  candidatePeaks.sort((a, b) => b.score - a.score);

  const dominantPeaks: DominantSpectralPeak[] = [];
  for (const cand of candidatePeaks) {
    if (dominantPeaks.length >= 12) break;
    const i = cand.idx;
    // Parabolic sub-bin interpolation in dB domain for 0.01 Hz precision
    const y0 = binPeakDb[i - 1];
    const y1 = binPeakDb[i];
    const y2 = binPeakDb[i + 1];
    const denom = 2 * (y0 - 2 * y1 + y2);
    const delta = Math.abs(denom) > 1e-6 ? Math.max(-0.5, Math.min(0.5, (y0 - y2) / denom)) : 0;
    const refinedHz = Math.round((binFreqs[i] + delta * binResHz) * 100) / 100;

    if (refinedHz < SPECTROMETER_MIN_HZ || refinedHz > SPECTROMETER_MAX_HZ) continue;

    // Enforce logarithmic separation (at least ~4% or 2.5 Hz apart) so peaks are well separated
    const tooClose = dominantPeaks.some(
      (existing) => Math.abs(existing.hz - refinedHz) < Math.max(2.2, existing.hz * 0.045),
    );
    if (tooClose) continue;

    const band = findBandForFreq(refinedHz);
    dominantPeaks.push({
      hz: refinedHz,
      note: freqToMusicalNote(refinedHz),
      peakDbfs: Math.round(binPeakDb[i] * 10) / 10,
      avgDbfs: Math.round(binAvgDb[i] * 10) / 10,
      bandId: band.id,
      bandLabel: `${band.label} (${band.shortLabel})`,
    });
  }

  // Sort displayed dominant peaks cleanly from lowest Hz (15 Hz) to highest Hz (2200 Hz)
  dominantPeaks.sort((a, b) => a.hz - b.hz);

  // 5. Time-synchronized 2D STFT Spectrogram Matrix (N = 8192 -> ~0.85 Hz/bin, 240 log channels 15-2200 Hz)
  const fftStft = new Radix2Fft(STFT_FFT_SIZE);
  const stftBinRes = sampleRateSub / STFT_FFT_SIZE;
  const hannStft = fftStft.hannWindow;
  const normScaleStft = 2 / fftStft.windowCoherentSum;

  const logMin = Math.log(SPECTROMETER_MIN_HZ);
  const logMax = Math.log(SPECTROMETER_MAX_HZ);
  const channelFreqs = new Float32Array(STFT_CHANNELS);
  const channelBinStart = new Uint32Array(STFT_CHANNELS);
  const channelBinEnd = new Uint32Array(STFT_CHANNELS);
  const stftMaxBin = (STFT_FFT_SIZE >> 1) - 1;

  for (let c = 0; c < STFT_CHANNELS; c++) {
    const t0 = c / STFT_CHANNELS;
    const tMid = (c + 0.5) / STFT_CHANNELS;
    const t1 = (c + 1) / STFT_CHANNELS;
    const f0 = Math.exp(logMin + t0 * (logMax - logMin));
    const fMid = Math.exp(logMin + tMid * (logMax - logMin));
    const f1 = Math.exp(logMin + t1 * (logMax - logMin));
    channelFreqs[c] = fMid;

    const b0 = Math.max(1, Math.min(stftMaxBin, Math.floor(f0 / stftBinRes)));
    const b1 = Math.max(b0, Math.min(stftMaxBin, Math.ceil(f1 / stftBinRes)));
    channelBinStart[c] = b0;
    channelBinEnd[c] = b1;
  }

  const maxStartStft = Math.max(0, samples.length - STFT_FFT_SIZE);
  const numTimeFrames =
    maxStartStft === 0
      ? 1
      : Math.min(MAX_STFT_FRAMES, Math.max(32, Math.round(durationSeconds * 1.4)));

  const spectrogramMatrix = new Uint8Array(numTimeFrames * STFT_CHANNELS);
  const realS = new Float32Array(STFT_FFT_SIZE);
  const imagS = new Float32Array(STFT_FFT_SIZE);
  const binMagsS = new Float32Array(stftMaxBin + 1);

  // Precompute compensation per STFT bin up to 2200 Hz
  const stftComp = new Float32Array(stftMaxBin + 1);
  for (let k = 0; k <= stftMaxBin; k++) {
    stftComp[k] = butterworthCompensationGain(k * stftBinRes, antiAliased);
  }

  const minRangeBin = Math.max(1, Math.floor(SPECTROMETER_MIN_HZ / stftBinRes));
  const maxRangeBin = Math.min(stftMaxBin, Math.ceil(SPECTROMETER_MAX_HZ / stftBinRes));

  const frameTimes = new Float32Array(numTimeFrames);
  const fullDbArr = new Float32Array(numTimeFrames);
  const infraDbArr = new Float32Array(numTimeFrames);
  const subDbArr = new Float32Array(numTimeFrames);
  const bassDbArr = new Float32Array(numTimeFrames);
  const midsDbArr = new Float32Array(numTimeFrames);
  const domHzArr = new Float32Array(numTimeFrames);

  for (let t = 0; t < numTimeFrames; t++) {
    const ratio = numTimeFrames > 1 ? t / (numTimeFrames - 1) : 0;
    frameTimes[t] = Math.round(ratio * durationSeconds * 100) / 100;

    const centerSample =
      numTimeFrames > 1
        ? Math.floor(ratio * samples.length)
        : Math.floor(samples.length / 2);
    const startSample = Math.max(
      0,
      Math.min(maxStartStft, centerSample - (STFT_FFT_SIZE >> 1)),
    );

    imagS.fill(0);
    for (let n = 0; n < STFT_FFT_SIZE; n++) {
      const idx = startSample + n;
      realS[n] = idx < samples.length ? samples[idx] * hannStft[n] : 0;
    }

    fftStft.transform(realS, imagS);

    let fullPow = 0;
    let infraPow = 0;
    let subPow = 0;
    let bassPow = 0;
    let midsPow = 0;
    let bestBin = minRangeBin;
    let bestMag = -1;

    for (let k = minRangeBin; k <= maxRangeBin; k++) {
      const re = realS[k];
      const im = imagS[k];
      const mag = Math.sqrt(re * re + im * im) * normScaleStft * stftComp[k];
      binMagsS[k] = mag;
      const hz = k * stftBinRes;
      if (hz < SPECTROMETER_MIN_HZ || hz > SPECTROMETER_MAX_HZ) continue;

      const p = mag * mag;
      fullPow += p;
      if (hz < 20) {
        infraPow += p;
      } else if (hz < 60) {
        subPow += p;
      } else if (hz < 180) {
        bassPow += p;
      } else {
        midsPow += p;
      }

      if (mag > bestMag) {
        bestMag = mag;
        bestBin = k;
      }
    }

    // Parabolic sub-bin interpolation for exact Dominant Hertz at frame t
    let refinedDomHz = bestBin * stftBinRes;
    if (bestBin > minRangeBin && bestBin < maxRangeBin && bestMag > 1e-6) {
      const m0 = linearToDb(binMagsS[bestBin - 1]);
      const m1 = linearToDb(binMagsS[bestBin]);
      const m2 = linearToDb(binMagsS[bestBin + 1]);
      const denom = 2 * (m0 - 2 * m1 + m2);
      if (Math.abs(denom) > 1e-6) {
        const delta = Math.max(-0.5, Math.min(0.5, (m0 - m2) / denom));
        refinedDomHz = (bestBin + delta) * stftBinRes;
      }
    }
    domHzArr[t] =
      Math.round(
        Math.max(SPECTROMETER_MIN_HZ, Math.min(SPECTROMETER_MAX_HZ, refinedDomHz)) * 10,
      ) / 10;

    fullDbArr[t] = Math.round(linearToDb(Math.sqrt(fullPow / 1.5)) * 10) / 10;
    infraDbArr[t] = Math.round(linearToDb(Math.sqrt(infraPow / 1.5)) * 10) / 10;
    subDbArr[t] = Math.round(linearToDb(Math.sqrt(subPow / 1.5)) * 10) / 10;
    bassDbArr[t] = Math.round(linearToDb(Math.sqrt(bassPow / 1.5)) * 10) / 10;
    midsDbArr[t] = Math.round(linearToDb(Math.sqrt(midsPow / 1.5)) * 10) / 10;

    const rowOffset = t * STFT_CHANNELS;
    for (let c = 0; c < STFT_CHANNELS; c++) {
      const b0 = channelBinStart[c];
      const b1 = channelBinEnd[c];
      let maxMag = 0;
      for (let k = b0; k <= b1; k++) {
        const mag =
          k >= minRangeBin && k <= maxRangeBin
            ? binMagsS[k]
            : Math.sqrt(realS[k] * realS[k] + imagS[k] * imagS[k]) *
              normScaleStft *
              stftComp[k];
        if (mag > maxMag) maxMag = mag;
      }
      spectrogramMatrix[rowOffset + c] = dbToUint8(linearToDb(maxMag));
    }
  }

  const fullEnergy = calibrateDbSeriesToEnergy(fullDbArr, 46);
  const infraEnergy = calibrateDbSeriesToEnergy(infraDbArr, 44);
  const subEnergy = calibrateDbSeriesToEnergy(subDbArr, 44);
  const bassEnergy = calibrateDbSeriesToEnergy(bassDbArr, 44);
  const midsEnergy = calibrateDbSeriesToEnergy(midsDbArr, 46);

  const energyTimeline: EnergyTimelinePoint[] = new Array<EnergyTimelinePoint>(numTimeFrames);
  for (let t = 0; t < numTimeFrames; t++) {
    const domHz = domHzArr[t];
    energyTimeline[t] = {
      frameIndex: t,
      timeSeconds: frameTimes[t],
      timeLabel: formatTimelineClock(frameTimes[t]),
      energyFull: fullEnergy[t],
      energyFullDb: fullDbArr[t],
      infraSub: infraEnergy[t],
      infraSubDb: infraDbArr[t],
      sub: subEnergy[t],
      subDb: subDbArr[t],
      bassKick: bassEnergy[t],
      bassKickDb: bassDbArr[t],
      mids: midsEnergy[t],
      midsDb: midsDbArr[t],
      dominantHz: domHz,
      dominantNote: freqToMusicalNote(domHz),
    };
  }

  const infraBand = separatedBands[0];
  const probe15 = infraSubProbes.find((p) => p.targetHz === 15);
  const probe17 = infraSubProbes.find((p) => p.targetHz === 17);

  const summary: SpectrometrySummary = {
    minHz: SPECTROMETER_MIN_HZ,
    maxHz: SPECTROMETER_MAX_HZ,
    binResolutionHz: Math.round(binResHz * 100) / 100,
    fftSize: HIGH_RES_FFT_SIZE,
    highPassCutApplied: false,
    infraSub15To20PeakDbfs: infraBand ? infraBand.peakDbfs : DB_FLOOR,
    infraSub15To20RmsDbfs: infraBand ? infraBand.rmsDbfs : DB_FLOOR,
    probe15HzPeakDbfs: probe15 ? probe15.peakDbfs : DB_FLOOR,
    probe17HzPeakDbfs: probe17 ? probe17.peakDbfs : DB_FLOOR,
    separatedBands,
    infraSubProbes,
    dominantPeaks,
  };

  return {
    summary,
    sampleRateOriginal: audioBuffer.sampleRate,
    sampleRateSub,
    durationSeconds,
    binFreqs,
    binAvgDb,
    binPeakDb,
    numTimeFrames,
    numChannels: STFT_CHANNELS,
    channelFreqs,
    spectrogramMatrix,
    energyTimeline,
  };
}
