import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type PointerEvent } from 'react';
import { Crosshair, RotateCcw } from 'lucide-react';
import type { PlaybackSyncState, SpectrometryData } from '../types/analysis';
import {
  freqToMusicalNote,
  SPECTROMETER_MAX_HZ,
  SPECTROMETER_MIN_HZ,
  uint8ToDb,
} from '../services/spectrometerEngine';

interface SpectrometerPanelProps {
  data: SpectrometryData;
  playbackRef?: MutableRefObject<PlaybackSyncState>;
  onSeekToSeconds?: (seconds: number) => void;
}

type ViewMode = 'spectrum' | 'spectrogram' | 'split';
type FreqScale = 'log' | 'linear';

interface ZoomRange {
  id: string;
  label: string;
  minHz: number;
  maxHz: number;
}

interface ProbeReadout {
  hz: number;
  note: string;
  bandLabel: string;
  avgDb: number;
  peakDb: number;
  liveDb: number | null;
  timeSeconds: number | null;
}

const ZOOM_PRESETS: ZoomRange[] = [
  { id: 'full', label: '15–2200 Hz', minHz: 15, maxHz: 2200 },
  { id: 'infra', label: '15–60 Hz', minHz: 15, maxHz: 60 },
  { id: 'sub-bass', label: '15–180 Hz', minHz: 15, maxHz: 180 },
  { id: 'low-mid', label: '180–700 Hz', minHz: 180, maxHz: 700 },
  { id: 'mid-high', label: '700–2200 Hz', minHz: 700, maxHz: 2200 },
];

const DB_MIN = -96;
const DB_MAX = 0;
const DB_TICKS = [0, -12, -24, -36, -48, -60, -72, -84, -96];
const MASTER_FREQ_TICKS = [
  15, 16, 17, 18, 19, 20, 22, 25, 28, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100,
  120, 140, 160, 180, 200, 250, 300, 350, 400, 450, 500, 600, 700, 800, 900,
  1000, 1200, 1400, 1600, 1800, 2000, 2200,
];

function formatHzLabel(hz: number): string {
  if (hz >= 1000) {
    const k = hz / 1000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return `${Math.round(hz)}`;
}

function formatTime(sec: number): string {
  const clamped = Math.max(0, Math.floor(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function freqToNorm(hz: number, minHz: number, maxHz: number, scale: FreqScale): number {
  const clamped = Math.max(minHz, Math.min(maxHz, hz));
  if (scale === 'linear') {
    return (clamped - minHz) / Math.max(1e-6, maxHz - minHz);
  }
  const logMin = Math.log(minHz);
  const logMax = Math.log(maxHz);
  return (Math.log(clamped) - logMin) / Math.max(1e-6, logMax - logMin);
}

function normToFreq(norm: number, minHz: number, maxHz: number, scale: FreqScale): number {
  const t = Math.max(0, Math.min(1, norm));
  if (scale === 'linear') {
    return minHz + t * (maxHz - minHz);
  }
  const logMin = Math.log(minHz);
  const logMax = Math.log(maxHz);
  return Math.exp(logMin + t * (logMax - logMin));
}

function dbToY(db: number, top: number, plotHeight: number): number {
  const clamped = Math.max(DB_MIN, Math.min(DB_MAX, db));
  const norm = (clamped - DB_MIN) / (DB_MAX - DB_MIN);
  return top + plotHeight * (1 - norm);
}

/**
 * Calibrated 256-entry scientific colormap (Obsidian -> Deep Cobalt -> Cyan -> Tactical Amber -> Incandescent White)
 */
function buildColorLut(): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256 * 3);
  const stops: Array<{ p: number; rgb: [number, number, number] }> = [
    { p: 0.0, rgb: [7, 9, 13] },
    { p: 0.22, rgb: [14, 24, 48] },
    { p: 0.45, rgb: [12, 74, 110] },
    { p: 0.65, rgb: [6, 182, 212] },
    { p: 0.82, rgb: [201, 129, 58] },
    { p: 0.94, rgb: [245, 184, 76] },
    { p: 1.0, rgb: [255, 247, 230] },
  ];

  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let s0 = stops[0];
    let s1 = stops[stops.length - 1];
    for (let k = 0; k < stops.length - 1; k++) {
      if (t >= stops[k].p && t <= stops[k + 1].p) {
        s0 = stops[k];
        s1 = stops[k + 1];
        break;
      }
    }
    const span = Math.max(1e-6, s1.p - s0.p);
    const localT = (t - s0.p) / span;
    lut[i * 3] = Math.round(s0.rgb[0] + (s1.rgb[0] - s0.rgb[0]) * localT);
    lut[i * 3 + 1] = Math.round(s0.rgb[1] + (s1.rgb[1] - s0.rgb[1]) * localT);
    lut[i * 3 + 2] = Math.round(s0.rgb[2] + (s1.rgb[2] - s0.rgb[2]) * localT);
  }
  return lut;
}

const COLOR_LUT = buildColorLut();

function findNearestBinIndex(freqs: Float32Array, targetHz: number): number {
  let lo = 0;
  let hi = freqs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (freqs[mid] < targetHz) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo > 0 && Math.abs(freqs[lo - 1] - targetHz) < Math.abs(freqs[lo] - targetHz)) {
    return lo - 1;
  }
  return lo;
}

function getLiveChannelDb(data: SpectrometryData, timeSeconds: number, freqHz: number): number {
  const { numTimeFrames, numChannels, durationSeconds, spectrogramMatrix } = data;
  if (numTimeFrames === 0 || numChannels === 0) return DB_MIN;
  const timeNorm =
    durationSeconds > 0 ? Math.max(0, Math.min(1, timeSeconds / durationSeconds)) : 0;
  const frameIdx = Math.min(numTimeFrames - 1, Math.round(timeNorm * (numTimeFrames - 1)));
  const logMin = Math.log(SPECTROMETER_MIN_HZ);
  const logMax = Math.log(SPECTROMETER_MAX_HZ);
  const cNorm =
    (Math.log(Math.max(SPECTROMETER_MIN_HZ, Math.min(SPECTROMETER_MAX_HZ, freqHz))) - logMin) /
    (logMax - logMin);
  const chIdx = Math.max(0, Math.min(numChannels - 1, Math.round(cNorm * (numChannels - 1))));
  return uint8ToDb(spectrogramMatrix[frameIdx * numChannels + chIdx]);
}

export function SpectrometerPanel({
  data,
  playbackRef,
  onSeekToSeconds,
}: SpectrometerPanelProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('spectrum');
  const [freqScale, setFreqScale] = useState<FreqScale>('log');
  const [activeRange, setActiveRange] = useState<ZoomRange>(ZOOM_PRESETS[0]);
  const [showLive, setShowLive] = useState(true);
  const [showAvg, setShowAvg] = useState(true);
  const [showPeak, setShowPeak] = useState(true);
  const [showBands, setShowBands] = useState(true);
  const [pinnedHz, setPinnedHz] = useState<number | null>(17);
  const [probe, setProbe] = useState<ProbeReadout | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const spectrumCanvasRef = useRef<HTMLCanvasElement>(null);
  const spectrogramCanvasRef = useRef<HTMLCanvasElement>(null);
  const hoverNormXRef = useRef<number | null>(null);
  const hoverNormYRef = useRef<number | null>(null);
  const hoverSourceRef = useRef<'spectrum' | 'spectrogram' | null>(null);

  const [canvasWidth, setCanvasWidth] = useState(820);

  // Measure container width responsively for crisp High-DPI rendering
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const updateWidth = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w > 120) setCanvasWidth(w);
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Pre-render offscreen 2D Spectrogram heatmap whenever zoom range or scale changes
  const offscreenHeatmap = useMemo(() => {
    const { numTimeFrames, numChannels, spectrogramMatrix } = data;
    if (numTimeFrames === 0 || numChannels === 0) return null;

    const imgW = numTimeFrames;
    const imgH = 180;
    const offscreen = document.createElement('canvas');
    offscreen.width = imgW;
    offscreen.height = imgH;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return null;

    const imgData = ctx.createImageData(imgW, imgH);
    const pixels = imgData.data;

    const logGlobalMin = Math.log(SPECTROMETER_MIN_HZ);
    const logGlobalSpan = Math.log(SPECTROMETER_MAX_HZ) - logGlobalMin;

    // Precompute channel mapping for each row y (0 = top = maxHz, imgH-1 = bottom = minHz)
    const rowToCh = new Uint16Array(imgH);
    for (let y = 0; y < imgH; y++) {
      const normY = 1 - y / Math.max(1, imgH - 1);
      const hz = normToFreq(normY, activeRange.minHz, activeRange.maxHz, freqScale);
      const globalNorm = (Math.log(hz) - logGlobalMin) / logGlobalSpan;
      rowToCh[y] = Math.max(0, Math.min(numChannels - 1, Math.round(globalNorm * (numChannels - 1))));
    }

    for (let y = 0; y < imgH; y++) {
      const ch = rowToCh[y];
      const rowPixelOffset = y * imgW * 4;
      for (let t = 0; t < imgW; t++) {
        const val = spectrogramMatrix[t * numChannels + ch];
        const lutIdx = val * 3;
        const pIdx = rowPixelOffset + t * 4;
        pixels[pIdx] = COLOR_LUT[lutIdx];
        pixels[pIdx + 1] = COLOR_LUT[lutIdx + 1];
        pixels[pIdx + 2] = COLOR_LUT[lutIdx + 2];
        pixels[pIdx + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return offscreen;
  }, [data, activeRange.minHz, activeRange.maxHz, freqScale]);

  const computeProbeForFreq = useCallback(
    (hz: number, timeSeconds: number | null, liveSec: number | null): ProbeReadout => {
      const idx = findNearestBinIndex(data.binFreqs, hz);
      const exactHz = Math.round(data.binFreqs[idx] * 10) / 10;
      const band =
        data.summary.separatedBands.find((b) => exactHz >= b.minHz && exactHz <= b.maxHz) ??
        data.summary.separatedBands[0];

      const effectiveSec = timeSeconds !== null ? timeSeconds : liveSec;
      const liveDb =
        effectiveSec !== null && (showLive || timeSeconds !== null)
          ? Math.round(getLiveChannelDb(data, effectiveSec, exactHz) * 10) / 10
          : null;

      return {
        hz: exactHz,
        note: freqToMusicalNote(exactHz),
        bandLabel: `${band.label} (${band.shortLabel})`,
        avgDb: Math.round(data.binAvgDb[idx] * 10) / 10,
        peakDb: Math.round(data.binPeakDb[idx] * 10) / 10,
        liveDb,
        timeSeconds,
      };
    },
    [data, showLive],
  );

  // Main 60 FPS RequestAnimationFrame rendering loop for both canvases (Zero React re-renders)
  useEffect(() => {
    let rafId = 0;

    const drawSpectrumCanvas = () => {
      const canvas = spectrumCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const height = viewMode === 'split' ? 240 : 320;
      const targetW = Math.floor(canvasWidth * dpr);
      const targetH = Math.floor(height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const padLeft = 42;
      const padRight = 14;
      const padTop = 24;
      const padBottom = 28;
      const plotW = Math.max(40, canvasWidth - padLeft - padRight);
      const plotH = Math.max(40, height - padTop - padBottom);

      // Background obsidian surface
      ctx.fillStyle = '#07090d';
      ctx.fillRect(0, 0, canvasWidth, height);

      // 1. Separated Band Zones (subtle vertical dividers & top headers)
      if (showBands) {
        for (let bIdx = 0; bIdx < data.summary.separatedBands.length; bIdx++) {
          const band = data.summary.separatedBands[bIdx];
          if (band.maxHz < activeRange.minHz || band.minHz > activeRange.maxHz) continue;
          const x0 =
            padLeft +
            freqToNorm(Math.max(band.minHz, activeRange.minHz), activeRange.minHz, activeRange.maxHz, freqScale) *
              plotW;
          const x1 =
            padLeft +
            freqToNorm(Math.min(band.maxHz, activeRange.maxHz), activeRange.minHz, activeRange.maxHz, freqScale) *
              plotW;
          const bw = x1 - x0;

          if (bIdx % 2 === 0) {
            ctx.fillStyle = 'rgba(255, 255, 255, 0.018)';
            ctx.fillRect(x0, padTop, bw, plotH);
          }

          // Top colored calibration strip per band (2px)
          ctx.fillStyle = band.color;
          ctx.globalAlpha = 0.72;
          ctx.fillRect(x0 + 0.5, padTop, Math.max(1, bw - 1), 2);
          ctx.globalAlpha = 1;

          // Subtle vertical separation line
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(Math.round(x0) + 0.5, padTop);
          ctx.lineTo(Math.round(x0) + 0.5, padTop + plotH);
          ctx.stroke();

          // Band label above plot if wide enough
          if (bw >= 38) {
            ctx.fillStyle = '#8b939e';
            ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.textAlign = 'center';
            ctx.fillText(band.shortLabel.replace(' Hz', ''), x0 + bw / 2, padTop - 7);
          }
        }
      }

      // 2. Horizontal dBFS grid
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'right';
      for (const db of DB_TICKS) {
        const y = Math.round(dbToY(db, padTop, plotH)) + 0.5;
        ctx.strokeStyle = db === -24 || db === -48 ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.045)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(padLeft + plotW, y);
        ctx.stroke();

        ctx.fillStyle = '#737b86';
        ctx.fillText(`${db}`, padLeft - 6, y + 3);
      }

      // 3. Vertical Frequency Ticks strictly within [activeRange.minHz, activeRange.maxHz]
      let lastLabelX = -100;
      ctx.textAlign = 'center';
      for (const hz of MASTER_FREQ_TICKS) {
        if (hz < activeRange.minHz || hz > activeRange.maxHz) continue;
        const x = padLeft + freqToNorm(hz, activeRange.minHz, activeRange.maxHz, freqScale) * plotW;
        const isInfraAnchor = hz === 15 || hz === 17 || hz === 20;

        ctx.strokeStyle = isInfraAnchor
          ? 'rgba(239, 68, 68, 0.24)'
          : 'rgba(255, 255, 255, 0.04)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, padTop);
        ctx.lineTo(Math.round(x) + 0.5, padTop + plotH);
        ctx.stroke();

        const minSpacing = isInfraAnchor ? 22 : 34;
        if (x - lastLabelX >= minSpacing || hz === activeRange.minHz || hz === activeRange.maxHz) {
          ctx.fillStyle = isInfraAnchor ? '#f87171' : '#8b939e';
          ctx.fillText(`${formatHzLabel(hz)}`, x, padTop + plotH + 15);
          lastLabelX = x;
        }
      }

      // Axis unit caption
      ctx.fillStyle = '#64748b';
      ctx.textAlign = 'left';
      ctx.fillText('dBFS', 4, padTop - 7);
      ctx.textAlign = 'right';
      ctx.fillText('Hz', padLeft + plotW, padTop + plotH + 25);

      // Clip drawing area to plot box
      ctx.save();
      ctx.beginPath();
      ctx.rect(padLeft, padTop, plotW, plotH);
      ctx.clip();

      const { binFreqs, binAvgDb, binPeakDb } = data;
      const startIdx = Math.max(0, findNearestBinIndex(binFreqs, activeRange.minHz) - 1);
      const endIdx = Math.min(binFreqs.length - 1, findNearestBinIndex(binFreqs, activeRange.maxHz) + 1);

      // Pixel-column aggregation (max per x-pixel prevents aliasing/dropping sharp narrow peaks!)
      const colCount = Math.max(1, Math.floor(plotW));
      const colAvg = new Float32Array(colCount).fill(DB_MIN);
      const colPeak = new Float32Array(colCount).fill(DB_MIN);
      const colHasData = new Uint8Array(colCount);

      for (let i = startIdx; i <= endIdx; i++) {
        const f = binFreqs[i];
        if (f < activeRange.minHz || f > activeRange.maxHz) continue;
        const norm = freqToNorm(f, activeRange.minHz, activeRange.maxHz, freqScale);
        const col = Math.min(colCount - 1, Math.max(0, Math.floor(norm * (colCount - 1))));
        if (!colHasData[col] || binAvgDb[i] > colAvg[col]) colAvg[col] = binAvgDb[i];
        if (!colHasData[col] || binPeakDb[i] > colPeak[col]) colPeak[col] = binPeakDb[i];
        colHasData[col] = 1;
      }

      // Fill gaps when zoomed far in (e.g. 15–60 Hz) by linear interpolation between populated columns
      const interpolateEmptyCols = (arr: Float32Array) => {
        let prevCol = -1;
        for (let c = 0; c < colCount; c++) {
          if (colHasData[c]) {
            if (prevCol >= 0 && c - prevCol > 1) {
              const v0 = arr[prevCol];
              const v1 = arr[c];
              const span = c - prevCol;
              for (let k = prevCol + 1; k < c; k++) {
                arr[k] = v0 + ((v1 - v0) * (k - prevCol)) / span;
              }
            } else if (prevCol === -1 && c > 0) {
              for (let k = 0; k < c; k++) arr[k] = arr[c];
            }
            prevCol = c;
          }
        }
        if (prevCol >= 0 && prevCol < colCount - 1) {
          for (let k = prevCol + 1; k < colCount; k++) arr[k] = arr[prevCol];
        }
      };
      interpolateEmptyCols(colAvg);
      interpolateEmptyCols(colPeak);

      // 4. RMS Average Area Fill + Line
      if (showAvg) {
        const avgGrad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
        avgGrad.addColorStop(0, 'rgba(201, 129, 58, 0.34)');
        avgGrad.addColorStop(1, 'rgba(201, 129, 58, 0.03)');

        ctx.beginPath();
        ctx.moveTo(padLeft, padTop + plotH);
        for (let c = 0; c < colCount; c++) {
          ctx.lineTo(padLeft + c, dbToY(colAvg[c], padTop, plotH));
        }
        ctx.lineTo(padLeft + colCount - 1, padTop + plotH);
        ctx.closePath();
        ctx.fillStyle = avgGrad;
        ctx.fill();

        ctx.beginPath();
        for (let c = 0; c < colCount; c++) {
          const x = padLeft + c;
          const y = dbToY(colAvg[c], padTop, plotH);
          if (c === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(201, 129, 58, 0.9)';
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }

      // 5. Peak Hold Trace
      if (showPeak) {
        ctx.beginPath();
        for (let c = 0; c < colCount; c++) {
          const x = padLeft + c;
          const y = dbToY(colPeak[c], padTop, plotH);
          if (c === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(245, 184, 76, 0.72)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 2]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 6. Live Playhead Synchronized Spectrum Bars + Phosphor Cyan Contour
      if (showLive) {
        const currentSec = playbackRef?.current.currentTime ?? 0;
        const barStep = colCount > 480 ? 4 : 3;
        const barW = Math.max(1.5, barStep - 1);

        ctx.fillStyle = 'rgba(6, 182, 212, 0.24)';
        for (let c = 0; c < colCount; c += barStep) {
          const norm = c / Math.max(1, colCount - 1);
          const f = normToFreq(norm, activeRange.minHz, activeRange.maxHz, freqScale);
          const liveDb = getLiveChannelDb(data, currentSec, f);
          const y = dbToY(liveDb, padTop, plotH);
          const barH = padTop + plotH - y;
          if (barH > 0.5) {
            ctx.fillRect(padLeft + c, y, barW, barH);
          }
        }

        ctx.beginPath();
        for (let c = 0; c < colCount; c += 2) {
          const norm = c / Math.max(1, colCount - 1);
          const f = normToFreq(norm, activeRange.minHz, activeRange.maxHz, freqScale);
          const liveDb = getLiveChannelDb(data, currentSec, f);
          const x = padLeft + c;
          const y = dbToY(liveDb, padTop, plotH);
          if (c === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // 7. Pinned Frequency Marker (defaults to 17 Hz so user immediately sees infra-sub separation!)
      if (pinnedHz !== null && pinnedHz >= activeRange.minHz && pinnedHz <= activeRange.maxHz) {
        const px =
          padLeft + freqToNorm(pinnedHz, activeRange.minHz, activeRange.maxHz, freqScale) * plotW;
        const binIdx = findNearestBinIndex(binFreqs, pinnedHz);
        const py = dbToY(binPeakDb[binIdx], padTop, plotH);

        ctx.strokeStyle = 'rgba(239, 68, 68, 0.85)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(Math.round(px) + 0.5, padTop);
        ctx.lineTo(Math.round(px) + 0.5, padTop + plotH);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(px, py, 3.5, 0, Math.PI * 2);
        ctx.fill();

        const label = `${pinnedHz.toFixed(pinnedHz < 100 ? 1 : 0)} Hz`;
        ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        const tw = ctx.measureText(label).width;
        const lx = Math.min(padLeft + plotW - tw - 8, Math.max(padLeft + 4, px + 5));
        ctx.fillStyle = 'rgba(10, 10, 10, 0.88)';
        ctx.fillRect(lx - 3, padTop + 5, tw + 6, 15);
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.6)';
        ctx.strokeRect(lx - 3, padTop + 5, tw + 6, 15);
        ctx.fillStyle = '#fca5a5';
        ctx.textAlign = 'left';
        ctx.fillText(label, lx, padTop + 16);
      }

      // 8. Interactive Crosshair
      if (hoverSourceRef.current === 'spectrum' && hoverNormXRef.current !== null) {
        const hx = padLeft + hoverNormXRef.current * plotW;
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(hx) + 0.5, padTop);
        ctx.lineTo(Math.round(hx) + 0.5, padTop + plotH);
        ctx.stroke();

        if (hoverNormYRef.current !== null) {
          const hy = padTop + hoverNormYRef.current * plotH;
          ctx.strokeStyle = 'rgba(226, 232, 240, 0.25)';
          ctx.beginPath();
          ctx.moveTo(padLeft, Math.round(hy) + 0.5);
          ctx.lineTo(padLeft + plotW, Math.round(hy) + 0.5);
          ctx.stroke();
        }
      }

      ctx.restore();

      // Plot frame border
      ctx.strokeStyle = '#252a33';
      ctx.lineWidth = 1;
      ctx.strokeRect(padLeft + 0.5, padTop + 0.5, plotW, plotH);

      ctx.restore();
    };

    const drawSpectrogramCanvas = () => {
      const canvas = spectrogramCanvasRef.current;
      if (!canvas || !offscreenHeatmap) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const height = viewMode === 'split' ? 190 : 300;
      const targetW = Math.floor(canvasWidth * dpr);
      const targetH = Math.floor(height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const padLeft = 48;
      const padRight = 14;
      const padTop = 14;
      const padBottom = 24;
      const plotW = Math.max(40, canvasWidth - padLeft - padRight);
      const plotH = Math.max(40, height - padTop - padBottom);

      ctx.fillStyle = '#07090d';
      ctx.fillRect(0, 0, canvasWidth, height);

      // Blit precomputed high-resolution 2D spectrogram heatmap
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(offscreenHeatmap, padLeft, padTop, plotW, plotH);

      // Horizontal Frequency Grid & Left Hz Labels (15 Hz bottom -> 2200 Hz top)
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'right';
      let lastY = 9999;
      for (const hz of MASTER_FREQ_TICKS) {
        if (hz < activeRange.minHz || hz > activeRange.maxHz) continue;
        const norm = freqToNorm(hz, activeRange.minHz, activeRange.maxHz, freqScale);
        const y = padTop + (1 - norm) * plotH;
        const isInfra = hz === 15 || hz === 17 || hz === 20;

        if (Math.abs(lastY - y) >= (isInfra ? 13 : 20) || hz === activeRange.minHz || hz === activeRange.maxHz) {
          ctx.strokeStyle = isInfra ? 'rgba(239, 68, 68, 0.35)' : 'rgba(255, 255, 255, 0.12)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(padLeft, Math.round(y) + 0.5);
          ctx.lineTo(padLeft + plotW, Math.round(y) + 0.5);
          ctx.stroke();

          ctx.fillStyle = isInfra ? '#f87171' : '#94a3b8';
          ctx.fillText(`${formatHzLabel(hz)}`, padLeft - 6, y + 3);
          lastY = y;
        }
      }

      // Bottom Time Axis
      const dur = Math.max(1, data.durationSeconds);
      const timeSteps = Math.min(8, Math.max(4, Math.floor(plotW / 90)));
      ctx.textAlign = 'center';
      ctx.fillStyle = '#8b939e';
      for (let i = 0; i <= timeSteps; i++) {
        const tNorm = i / timeSteps;
        const x = padLeft + tNorm * plotW;
        ctx.fillText(formatTime(tNorm * dur), x, padTop + plotH + 15);
      }

      // Live Playhead Vertical Line
      const currentSec = playbackRef?.current.currentTime ?? 0;
      if (dur > 0) {
        const playX = padLeft + Math.max(0, Math.min(1, currentSec / dur)) * plotW;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(playX, padTop);
        ctx.lineTo(playX, padTop + plotH);
        ctx.stroke();
      }

      // Interactive Crosshair on Spectrogram
      if (
        hoverSourceRef.current === 'spectrogram' &&
        hoverNormXRef.current !== null &&
        hoverNormYRef.current !== null
      ) {
        const hx = padLeft + hoverNormXRef.current * plotW;
        const hy = padTop + hoverNormYRef.current * plotH;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(hx) + 0.5, padTop);
        ctx.lineTo(Math.round(hx) + 0.5, padTop + plotH);
        ctx.moveTo(padLeft, Math.round(hy) + 0.5);
        ctx.lineTo(padLeft + plotW, Math.round(hy) + 0.5);
        ctx.stroke();
      }

      ctx.strokeStyle = '#252a33';
      ctx.lineWidth = 1;
      ctx.strokeRect(padLeft + 0.5, padTop + 0.5, plotW, plotH);
      ctx.restore();
    };

    const tick = () => {
      if (viewMode === 'spectrum' || viewMode === 'split') {
        drawSpectrumCanvas();
      }
      if (viewMode === 'spectrogram' || viewMode === 'split') {
        drawSpectrogramCanvas();
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    data,
    viewMode,
    freqScale,
    activeRange,
    showLive,
    showAvg,
    showPeak,
    showBands,
    pinnedHz,
    canvasWidth,
    offscreenHeatmap,
    playbackRef,
  ]);

  const handleSpectrumPointer = (e: PointerEvent<HTMLCanvasElement>, lockPin: boolean) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const padLeft = 42;
    const padRight = 14;
    const padTop = 24;
    const padBottom = 28;
    const plotW = Math.max(1, rect.width - padLeft - padRight);
    const plotH = Math.max(1, rect.height - padTop - padBottom);
    const normX = Math.max(0, Math.min(1, (e.clientX - rect.left - padLeft) / plotW));
    const normY = Math.max(0, Math.min(1, (e.clientY - rect.top - padTop) / plotH));

    hoverNormXRef.current = normX;
    hoverNormYRef.current = normY;
    hoverSourceRef.current = 'spectrum';

    const hz = normToFreq(normX, activeRange.minHz, activeRange.maxHz, freqScale);
    const liveSec = playbackRef?.current.currentTime ?? 0;
    const readout = computeProbeForFreq(hz, null, liveSec);
    setProbe(readout);
    if (lockPin) {
      setPinnedHz(readout.hz);
    }
  };

  const handleSpectrogramPointer = (e: PointerEvent<HTMLCanvasElement>, shouldSeek: boolean) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const padLeft = 48;
    const padRight = 14;
    const padTop = 14;
    const padBottom = 24;
    const plotW = Math.max(1, rect.width - padLeft - padRight);
    const plotH = Math.max(1, rect.height - padTop - padBottom);
    const normX = Math.max(0, Math.min(1, (e.clientX - rect.left - padLeft) / plotW));
    const normY = Math.max(0, Math.min(1, (e.clientY - rect.top - padTop) / plotH));

    hoverNormXRef.current = normX;
    hoverNormYRef.current = normY;
    hoverSourceRef.current = 'spectrogram';

    const timeSeconds = Math.round(normX * data.durationSeconds * 10) / 10;
    const hz = normToFreq(1 - normY, activeRange.minHz, activeRange.maxHz, freqScale);
    const readout = computeProbeForFreq(hz, timeSeconds, timeSeconds);
    setProbe(readout);

    if (shouldSeek && onSeekToSeconds) {
      onSeekToSeconds(timeSeconds);
    }
  };

  const clearHover = () => {
    hoverNormXRef.current = null;
    hoverNormYRef.current = null;
    hoverSourceRef.current = null;
  };

  const handleSelectBandZoom = (bandId: string, minHz: number, maxHz: number, label: string) => {
    if (activeRange.id === `band:${bandId}`) {
      setActiveRange(ZOOM_PRESETS[0]);
      return;
    }
    setActiveRange({
      id: `band:${bandId}`,
      label: `${label} (${minHz}–${maxHz} Hz)`,
      minHz,
      maxHz,
    });
  };

  const handlePinFrequency = (hz: number) => {
    setPinnedHz(hz);
    const liveSec = playbackRef?.current.currentTime ?? 0;
    setProbe(computeProbeForFreq(hz, null, liveSec));
    if (hz < activeRange.minHz || hz > activeRange.maxHz) {
      setActiveRange(ZOOM_PRESETS[0]);
    }
  };

  const { summary } = data;
  const defaultReadout = useMemo(
    () => computeProbeForFreq(pinnedHz ?? 17, null, null),
    [computeProbeForFreq, pinnedHz],
  );
  const activeReadout = probe ?? defaultReadout;

  return (
    <section
      aria-label="Espectrômetro de Precisão 15 Hz a 2200 Hz"
      className="tactical-border w-full bg-[#0a0a0a] p-4 sm:p-5 flex flex-col gap-5"
    >
      {/* Header Row */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 border-b border-[#1d2128] pb-3.5">
        <div>
          <h2 className="font-display text-lg sm:text-xl tracking-widest text-[#e5e7eb] uppercase m-0">
            Espectrômetro de Precisão · 15 Hz – 2200 Hz
          </h2>
          <p className="font-mono text-[11px] text-[#8b939e] mt-1 tabular-nums">
            Faixa estrita 15–2200 Hz
            <span className="mx-1.5" aria-hidden="true">·</span>
            Sem corte em 20 Hz
            <span className="mx-1.5" aria-hidden="true">·</span>
            Resolução {summary.binResolutionHz.toFixed(2)} Hz/bin
            <span className="mx-1.5" aria-hidden="true">·</span>
            FFT {summary.fftSize} pts
            <span className="mx-1.5" aria-hidden="true">·</span>
            12 bandas separadas
          </p>
        </div>

        {/* View Mode & Scale Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex bg-[#11141a] border border-[#252a33] p-0.5">
            {(
              [
                { id: 'spectrum', label: 'Espectro' },
                { id: 'spectrogram', label: '2D Mapa' },
                { id: 'split', label: 'Misto' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setViewMode(m.id)}
                className={`min-h-[34px] px-3 py-1 font-mono text-[11px] whitespace-nowrap transition-colors cursor-pointer ${
                  viewMode === m.id
                    ? 'bg-[#c9813a] text-black font-bold'
                    : 'text-[#9ca3af] hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="inline-flex bg-[#11141a] border border-[#252a33] p-0.5">
            <button
              type="button"
              onClick={() => setFreqScale('log')}
              className={`min-h-[34px] px-2.5 py-1 font-mono text-[11px] whitespace-nowrap transition-colors cursor-pointer ${
                freqScale === 'log'
                  ? 'bg-[#1f2937] text-[#22d3ee] font-bold'
                  : 'text-[#8b939e] hover:text-white'
              }`}
            >
              Log
            </button>
            <button
              type="button"
              onClick={() => setFreqScale('linear')}
              className={`min-h-[34px] px-2.5 py-1 font-mono text-[11px] whitespace-nowrap transition-colors cursor-pointer ${
                freqScale === 'linear'
                  ? 'bg-[#1f2937] text-[#22d3ee] font-bold'
                  : 'text-[#8b939e] hover:text-white'
              }`}
            >
              Linear
            </button>
          </div>
        </div>
      </div>

      {/* Zoom Presets & Layer Visibility Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {ZOOM_PRESETS.map((preset) => {
            const isActive = activeRange.id === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => setActiveRange(preset)}
                className={`min-h-[34px] px-3 py-1 font-mono text-[11px] border whitespace-nowrap transition-colors cursor-pointer tabular-nums ${
                  isActive
                    ? 'border-[#c9813a] bg-[#c9813a]/15 text-[#f3b673] font-semibold'
                    : 'border-[#252a33] bg-[#0f1217] text-[#9ca3af] hover:border-[#4b5563] hover:text-white'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
          {activeRange.id.startsWith('band:') && (
            <button
              type="button"
              onClick={() => setActiveRange(ZOOM_PRESETS[0])}
              className="min-h-[34px] px-3 py-1 font-mono text-[11px] border border-[#22d3ee]/60 bg-[#22d3ee]/10 text-[#67e8f9] whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              {activeRange.label}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: 'live', label: 'Ao Vivo', active: showLive, toggle: () => setShowLive((v) => !v), swatch: '#22d3ee' },
              { key: 'avg', label: 'Média RMS', active: showAvg, toggle: () => setShowAvg((v) => !v), swatch: '#c9813a' },
              { key: 'peak', label: 'Peak Hold', active: showPeak, toggle: () => setShowPeak((v) => !v), swatch: '#f5b84c' },
              { key: 'bands', label: 'Bandas', active: showBands, toggle: () => setShowBands((v) => !v), swatch: '#94a3b8' },
            ] as const
          ).map((layer) => (
            <button
              key={layer.key}
              type="button"
              onClick={layer.toggle}
              className={`min-h-[34px] px-2.5 py-1 font-mono text-[11px] border whitespace-nowrap inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                layer.active
                  ? 'border-[#334155] bg-[#141923] text-[#e5e7eb]'
                  : 'border-[#1d2128] bg-[#0a0c10] text-[#5c6370]'
              }`}
            >
              <span
                className="w-2.5 h-0.5 inline-block shrink-0"
                style={{ backgroundColor: layer.active ? layer.swatch : '#3f4550' }}
                aria-hidden="true"
              />
              {layer.label}
            </button>
          ))}
        </div>
      </div>

      {/* Live Crosshair Telemetry HUD Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 bg-[#0d1016] border border-[#1f242d] px-3 py-2.5 font-mono tabular-nums">
        <div>
          <span className="text-[10px] text-[#737b86] block uppercase">Frequência Sonda</span>
          <span className="text-sm font-bold text-white inline-flex items-center gap-1.5">
            <Crosshair className="w-3.5 h-3.5 text-[#ef4444]" />
            {activeReadout.hz.toFixed(1)} Hz
          </span>
        </div>
        <div>
          <span className="text-[10px] text-[#737b86] block uppercase">Nota Musical</span>
          <span className="text-sm font-semibold text-[#e5e7eb]">{activeReadout.note}</span>
        </div>
        <div className="col-span-2 sm:col-span-1">
          <span className="text-[10px] text-[#737b86] block uppercase">Zona Separada</span>
          <span className="text-xs font-semibold text-[#c9813a] truncate block">
            {activeReadout.bandLabel}
          </span>
        </div>
        <div>
          <span className="text-[10px] text-[#737b86] block uppercase">Pico Máx.</span>
          <span className="text-sm font-semibold text-[#f5b84c]">
            {activeReadout.peakDb.toFixed(1)} dBFS
          </span>
        </div>
        <div>
          <span className="text-[10px] text-[#737b86] block uppercase">Média RMS</span>
          <span className="text-sm font-semibold text-[#d1d5db]">
            {activeReadout.avgDb.toFixed(1)} dBFS
          </span>
        </div>
        <div>
          <span className="text-[10px] text-[#737b86] block uppercase">
            {activeReadout.timeSeconds !== null
              ? `No Tempo ${formatTime(activeReadout.timeSeconds)}`
              : 'No Playhead'}
          </span>
          <span className="text-sm font-semibold text-[#22d3ee]">
            {activeReadout.liveDb !== null ? `${activeReadout.liveDb.toFixed(1)} dBFS` : '—'}
          </span>
        </div>
      </div>

      {/* Main High-DPI Canvas Viewport */}
      <div ref={stageRef} className="w-full flex flex-col gap-3">
        {(viewMode === 'spectrum' || viewMode === 'split') && (
          <div className="w-full overflow-hidden">
            <canvas
              ref={spectrumCanvasRef}
              onPointerMove={(e) => handleSpectrumPointer(e, false)}
              onPointerDown={(e) => handleSpectrumPointer(e, true)}
              onPointerLeave={clearHover}
              style={{ width: '100%', height: viewMode === 'split' ? '240px' : '320px' }}
              className="block cursor-crosshair touch-none select-none"
            />
          </div>
        )}

        {(viewMode === 'spectrogram' || viewMode === 'split') && (
          <div className="w-full overflow-hidden">
            <div className="flex items-center justify-between text-[10px] font-mono text-[#737b86] mb-1">
              <span>Espectrograma Tempo × Frequência ({activeRange.minHz}–{activeRange.maxHz} Hz · clique para saltar no tempo)</span>
              <span className="tabular-nums">-96 dB → 0 dBFS</span>
            </div>
            <canvas
              ref={spectrogramCanvasRef}
              onPointerMove={(e) => handleSpectrogramPointer(e, false)}
              onPointerDown={(e) => handleSpectrogramPointer(e, true)}
              onPointerLeave={clearHover}
              style={{ width: '100%', height: viewMode === 'split' ? '190px' : '300px' }}
              className="block cursor-crosshair touch-none select-none"
            />
          </div>
        )}
      </div>

      {/* Dedicated Infra-Sub Spot Inspection Strip (15 Hz – 30 Hz, explicitly preserving 15 Hz & 17 Hz!) */}
      <div className="border-t border-[#1d2128] pt-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-2.5">
          <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-[#f87171]">
            Sonda Infra-Sub Direta (15 Hz – 30 Hz · Sem Filtro HPF em 20 Hz)
          </h3>
          <span className="font-mono text-[11px] text-[#8b939e] tabular-nums">
            15 Hz: {summary.probe15HzPeakDbfs.toFixed(1)} dBFS · 17 Hz: {summary.probe17HzPeakDbfs.toFixed(1)} dBFS · Clique para travar marcador
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 lg:grid-cols-10 gap-1.5">
          {summary.infraSubProbes.map((item) => {
            const isHighlighted = item.targetHz === 15 || item.targetHz === 17;
            const isPinned = pinnedHz !== null && Math.abs(pinnedHz - item.targetHz) < 0.7;
            const fillPct = Math.max(0, Math.min(100, ((item.peakDbfs - DB_MIN) / -DB_MIN) * 100));

            return (
              <button
                key={item.targetHz}
                type="button"
                onClick={() => {
                  setActiveRange(ZOOM_PRESETS[1]); // Auto-zoom 15-60 Hz for crystal-clear view
                  setPinnedHz(item.measuredHz);
                  const liveSec = playbackRef?.current.currentTime ?? 0;
                  setProbe(computeProbeForFreq(item.measuredHz, null, liveSec));
                }}
                className={`p-2 text-left border transition-colors cursor-pointer font-mono tabular-nums ${
                  isPinned
                    ? 'border-[#ef4444] bg-[#241114]'
                    : isHighlighted
                      ? 'border-[#7f1d1d] bg-[#160d0f] hover:border-[#ef4444]'
                      : 'border-[#1f242d] bg-[#0e1116] hover:border-[#4b5563]'
                }`}
              >
                <div className="flex items-baseline justify-between gap-1">
                  <span className={`text-xs font-bold ${isHighlighted ? 'text-[#fca5a5]' : 'text-[#e5e7eb]'}`}>
                    {item.targetHz} Hz
                  </span>
                  <span className="text-[9px] text-[#737b86]">{item.note.split(' ')[0]}</span>
                </div>
                <div className="text-[11px] font-semibold text-white mt-1">
                  {item.peakDbfs.toFixed(1)} <span className="text-[9px] text-[#737b86]">dB</span>
                </div>
                <div className="text-[9px] text-[#8b939e]">RMS {item.avgDbfs.toFixed(0)}</div>
                <div className="w-full h-1 bg-[#1b2029] mt-1.5 overflow-hidden">
                  <div
                    className="h-full"
                    style={{
                      width: `${fillPct}%`,
                      backgroundColor: item.active ? '#ef4444' : '#475569',
                    }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 12 Finely Separated Frequency Bands (15 Hz – 2200 Hz) */}
      <div className="border-t border-[#1d2128] pt-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-3">
          <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-[#c9813a]">
            12 Bandas Espectrais Separadas (15 Hz – 2200 Hz)
          </h3>
          <span className="font-mono text-[11px] text-[#8b939e]">
            Clique em qualquer banda para isolar o zoom no gráfico
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
          {summary.separatedBands.map((band) => {
            const isSelected = activeRange.id === `band:${band.id}`;
            const peakFill = Math.max(0, Math.min(100, ((band.peakDbfs - DB_MIN) / -DB_MIN) * 100));

            return (
              <button
                key={band.id}
                type="button"
                onClick={() => handleSelectBandZoom(band.id, band.minHz, band.maxHz, band.label)}
                className={`p-3 text-left border transition-colors cursor-pointer font-mono tabular-nums ${
                  isSelected
                    ? 'border-[#22d3ee] bg-[#0e1b22]'
                    : 'border-[#1f242d] bg-[#0d1016] hover:border-[#3b4252]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#e5e7eb] truncate">{band.label}</span>
                  <span className="text-[10px] font-semibold shrink-0" style={{ color: band.color }}>
                    {band.shortLabel}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1 mt-2 text-[11px]">
                  <div>
                    <span className="text-[9px] text-[#737b86] block">PICO</span>
                    <span className="text-[#f3f4f6] font-semibold">{band.peakDbfs.toFixed(1)}</span>
                  </div>
                  <div>
                    <span className="text-[9px] text-[#737b86] block">RMS</span>
                    <span className="text-[#cbd5e1]">{band.rmsDbfs.toFixed(1)}</span>
                  </div>
                  <div>
                    <span className="text-[9px] text-[#737b86] block">ENERGIA</span>
                    <span className="text-[#c9813a] font-semibold">{band.energyPercent.toFixed(1)}%</span>
                  </div>
                </div>

                <div className="w-full h-1 bg-[#1b2029] mt-2 overflow-hidden">
                  <div
                    className="h-full"
                    style={{ width: `${peakFill}%`, backgroundColor: band.color }}
                  />
                </div>

                <div className="mt-1.5 flex items-center justify-between text-[10px] text-[#8b939e]">
                  <span>Foco: {band.dominantHz.toFixed(1)} Hz</span>
                  <span>{band.dominantNote}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Top Dominant Discrete Frequency Peaks Table */}
      {summary.dominantPeaks.length > 0 && (
        <div className="border-t border-[#1d2128] pt-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 mb-2.5">
            <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-[#e5e7eb]">
              Frequências Dominantes Separadas (15 Hz – 2200 Hz)
            </h3>
            <span className="font-mono text-[11px] text-[#8b939e]">
              Interpolação parabólica sub-bin · Clique na linha para marcar no espectrômetro
            </span>
          </div>

          <div className="overflow-x-auto border border-[#1f242d]">
            <table className="w-full text-left border-collapse font-mono text-xs tabular-nums">
              <thead>
                <tr className="bg-[#11151d] border-b border-[#1f242d] text-[10px] text-[#8b939e] uppercase">
                  <th className="py-2 px-3 font-semibold">Frequência</th>
                  <th className="py-2 px-3 font-semibold">Nota</th>
                  <th className="py-2 px-3 font-semibold">Pico dBFS</th>
                  <th className="py-2 px-3 font-semibold">RMS dBFS</th>
                  <th className="py-2 px-3 font-semibold">Banda</th>
                </tr>
              </thead>
              <tbody>
                {summary.dominantPeaks.map((peak) => {
                  const isPinned = pinnedHz !== null && Math.abs(pinnedHz - peak.hz) < 0.8;
                  return (
                    <tr
                      key={`${peak.hz}-${peak.bandId}`}
                      onClick={() => handlePinFrequency(peak.hz)}
                      className={`border-b border-[#181c24] cursor-pointer transition-colors ${
                        isPinned
                          ? 'bg-[#241414] text-white'
                          : 'bg-[#0b0e13] text-[#d1d5db] hover:bg-[#131822]'
                      }`}
                    >
                      <td className="py-2 px-3 font-bold text-[#22d3ee]">
                        {peak.hz.toFixed(2)} Hz
                      </td>
                      <td className="py-2 px-3 text-[#e5e7eb]">{peak.note}</td>
                      <td className="py-2 px-3 font-semibold text-[#f5b84c]">
                        {peak.peakDbfs.toFixed(1)} dBFS
                      </td>
                      <td className="py-2 px-3 text-[#9ca3af]">{peak.avgDbfs.toFixed(1)} dBFS</td>
                      <td className="py-2 px-3 text-[#c9813a]">{peak.bandLabel}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
