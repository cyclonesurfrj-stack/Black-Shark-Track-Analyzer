import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type MutableRefObject,
} from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type MouseHandlerDataParam,
  type TooltipContentProps,
} from 'recharts';
import { Activity, Crosshair } from 'lucide-react';
import type {
  PlaybackSyncState,
  SpectrometryData,
  TrackSection,
} from '../types/analysis';
import {
  calibrateDbSeriesToEnergy,
  freqToMusicalNote,
  SPECTROMETER_MAX_HZ,
  SPECTROMETER_MIN_HZ,
  uint8ToDb,
} from '../services/spectrometerEngine';

interface EnergyTimelinePanelProps {
  data: SpectrometryData;
  structureData?: TrackSection[] | null;
  firstDownbeatSeconds?: number | null;
  playbackRef?: MutableRefObject<PlaybackSyncState>;
  onSeekToSeconds?: (seconds: number) => void;
}

type FrequencyLensId = 'full' | 'infra' | 'sub' | 'bass' | 'mids' | 'customHz';

interface FrequencyLensOption {
  id: FrequencyLensId;
  label: string;
  rangeText: string;
  stroke: string;
}

interface PlottedEnergyPoint {
  frameIndex: number;
  timeSeconds: number;
  timeLabel: string;
  energyLevel: number;
  levelDb: number;
  dominantHz: number;
  dominantNote: string;
  sectionName: string | null;
}

const LENS_OPTIONS: FrequencyLensOption[] = [
  {
    id: 'full',
    label: 'Total 15–2200 Hz',
    rangeText: '15–2200 Hz (Sem corte 20 Hz)',
    stroke: '#c9813a',
  },
  {
    id: 'infra',
    label: 'Infra-Sub',
    rangeText: '15–20 Hz',
    stroke: '#ef4444',
  },
  {
    id: 'sub',
    label: 'Sub-Grave',
    rangeText: '20–60 Hz',
    stroke: '#f97316',
  },
  {
    id: 'bass',
    label: 'Kick & Bass',
    rangeText: '60–180 Hz',
    stroke: '#eab308',
  },
  {
    id: 'mids',
    label: 'Médios',
    rangeText: '180–2200 Hz',
    stroke: '#38bdf8',
  },
  {
    id: 'customHz',
    label: 'Sonda Hz Fixa',
    rangeText: 'Alvo Individual Hz',
    stroke: '#22d3ee',
  },
];

const QUICK_HZ_TARGETS = [15, 17, 20, 40, 60, 100, 250, 1000];

function formatAxisClock(sec: number): string {
  const clamped = Math.max(0, Math.round(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatPreciseClock(sec: number): string {
  const clamped = Math.max(0, sec);
  const m = Math.floor(clamped / 60);
  const s = Math.floor(clamped % 60);
  const tenths = Math.floor((clamped - Math.floor(clamped)) * 10);
  return `${m}:${String(s).padStart(2, '0')}.${tenths}`;
}

function resolveSectionAtTime(
  seconds: number,
  sections?: TrackSection[] | null,
): string | null {
  if (!sections || sections.length === 0) return null;
  for (const sec of sections) {
    if (seconds >= sec.start_time_seconds && seconds <= sec.end_time_seconds) {
      return sec.section;
    }
  }
  return null;
}

function findNearestChannelIndex(channelFreqs: Float32Array, targetHz: number): number {
  let bestIdx = 0;
  let minDiff = Infinity;
  for (let i = 0; i < channelFreqs.length; i++) {
    const diff = Math.abs(channelFreqs[i] - targetHz);
    if (diff < minDiff) {
      minDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function renderCustomTooltip(props: TooltipContentProps<number, string>) {
  const { active, payload } = props;
  if (!active || !payload || payload.length === 0) return null;

  const firstEntry = payload[0];
  const point = firstEntry?.payload as PlottedEnergyPoint | undefined;
  if (!point) return null;

  return (
    <div className="bg-[#0b0e14] border border-[#2a313d] px-3 py-2.5 font-mono text-xs tabular-nums shadow-lg">
      <div className="flex items-center justify-between gap-4 border-b border-[#1d232e] pb-1.5 mb-1.5">
        <span className="font-bold text-[#e5e7eb]">
          Tempo {formatPreciseClock(point.timeSeconds)}
        </span>
        {point.sectionName && (
          <span className="text-[10px] text-[#c9813a] uppercase">
            {point.sectionName}
          </span>
        )}
      </div>

      <div className="space-y-1 text-[11px]">
        <div className="flex items-center justify-between gap-4">
          <span className="text-[#8b939e]">Energy Level:</span>
          <span className="font-bold text-[#f5b84c]">
            {point.energyLevel.toFixed(1)} / 100
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-[#8b939e]">Potência Física:</span>
          <span className="text-[#d1d5db]">{point.levelDb.toFixed(1)} dBFS</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-[#8b939e]">Pico Dominante:</span>
          <span className="font-bold text-[#22d3ee]">
            {point.dominantHz.toFixed(1)} Hz ({point.dominantNote})
          </span>
        </div>
      </div>
    </div>
  );
}

export function EnergyTimelinePanel({
  data,
  structureData,
  firstDownbeatSeconds,
  playbackRef,
  onSeekToSeconds,
}: EnergyTimelinePanelProps) {
  const [activeLens, setActiveLens] = useState<FrequencyLensId>('full');
  const [targetHz, setTargetHz] = useState<number>(17);
  const [hzInput, setHzInput] = useState<string>('17');
  const [showDominantHzLine, setShowDominantHzLine] = useState<boolean>(true);
  const [liveTimeSec, setLiveTimeSec] = useState<number>(0);

  // Lightweight throttled playhead reader (~12.5 Hz) to keep Recharts synchronized smoothly
  useEffect(() => {
    if (!playbackRef) return;
    const intervalId = window.setInterval(() => {
      const current = playbackRef.current.currentTime;
      setLiveTimeSec((prev) => (Math.abs(current - prev) >= 0.08 ? current : prev));
    }, 80);
    return () => window.clearInterval(intervalId);
  }, [playbackRef]);

  // Extract single-Hertz trajectory from spectrogramMatrix when customHz lens is selected
  const customHzSeries = useMemo(() => {
    const { numTimeFrames, numChannels, channelFreqs, spectrogramMatrix } = data;
    if (numTimeFrames === 0 || numChannels === 0) {
      return {
        measuredHz: targetHz,
        energy: new Float32Array(0),
        db: new Float32Array(0),
      };
    }

    const chIdx = findNearestChannelIndex(channelFreqs, targetHz);
    const measuredHz = Math.round(channelFreqs[chIdx] * 10) / 10;
    const dbArr = new Float32Array(numTimeFrames);

    for (let t = 0; t < numTimeFrames; t++) {
      dbArr[t] = Math.round(uint8ToDb(spectrogramMatrix[t * numChannels + chIdx]) * 10) / 10;
    }

    const energyArr = calibrateDbSeriesToEnergy(dbArr, 44);
    return { measuredHz, energy: energyArr, db: dbArr };
  }, [data, targetHz]);

  // Build unified Recharts dataset for the active Frequency / Hertz lens
  const chartData = useMemo<PlottedEnergyPoint[]>(() => {
    return data.energyTimeline.map((pt, idx) => {
      let energyLevel: number;
      let levelDb: number;

      switch (activeLens) {
        case 'infra':
          energyLevel = pt.infraSub;
          levelDb = pt.infraSubDb;
          break;
        case 'sub':
          energyLevel = pt.sub;
          levelDb = pt.subDb;
          break;
        case 'bass':
          energyLevel = pt.bassKick;
          levelDb = pt.bassKickDb;
          break;
        case 'mids':
          energyLevel = pt.mids;
          levelDb = pt.midsDb;
          break;
        case 'customHz':
          energyLevel = customHzSeries.energy[idx] ?? 0;
          levelDb = customHzSeries.db[idx] ?? -96;
          break;
        case 'full':
        default:
          energyLevel = pt.energyFull;
          levelDb = pt.energyFullDb;
          break;
      }

      return {
        frameIndex: pt.frameIndex,
        timeSeconds: pt.timeSeconds,
        timeLabel: pt.timeLabel,
        energyLevel,
        levelDb,
        dominantHz: pt.dominantHz,
        dominantNote: pt.dominantNote,
        sectionName: resolveSectionAtTime(pt.timeSeconds, structureData),
      };
    });
  }, [data.energyTimeline, activeLens, customHzSeries, structureData]);

  const currentLensMeta = useMemo(
    () => LENS_OPTIONS.find((opt) => opt.id === activeLens) ?? LENS_OPTIONS[0],
    [activeLens],
  );

  // Locate nearest timeline sample to live playhead for synchronized telemetry HUD
  const livePoint = useMemo<PlottedEnergyPoint | null>(() => {
    if (chartData.length === 0) return null;
    let best = chartData[0];
    let bestDiff = Math.abs(best.timeSeconds - liveTimeSec);
    for (let i = 1; i < chartData.length; i++) {
      const diff = Math.abs(chartData[i].timeSeconds - liveTimeSec);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = chartData[i];
      }
    }
    return best;
  }, [chartData, liveTimeSec]);

  // Peak & average summary across track for the active lens
  const summaryStats = useMemo(() => {
    if (chartData.length === 0) {
      return { peakEnergy: 0, avgEnergy: 0, peakTimeSec: 0, peakHz: 0 };
    }
    let peakEnergy = -1;
    let peakTimeSec = 0;
    let peakHz = chartData[0].dominantHz;
    let sumEnergy = 0;

    for (const pt of chartData) {
      sumEnergy += pt.energyLevel;
      if (pt.energyLevel > peakEnergy) {
        peakEnergy = pt.energyLevel;
        peakTimeSec = pt.timeSeconds;
        peakHz = pt.dominantHz;
      }
    }

    return {
      peakEnergy: Math.round(peakEnergy * 10) / 10,
      avgEnergy: Math.round((sumEnergy / chartData.length) * 10) / 10,
      peakTimeSec,
      peakHz,
    };
  }, [chartData]);

  const handleChartClick = (state: MouseHandlerDataParam) => {
    if (!onSeekToSeconds || chartData.length === 0) return;

    if (typeof state.activeLabel === 'number' && Number.isFinite(state.activeLabel)) {
      onSeekToSeconds(Math.max(0, Math.min(data.durationSeconds, state.activeLabel)));
      return;
    }

    if (typeof state.activeTooltipIndex === 'number') {
      const targetPt = chartData[state.activeTooltipIndex];
      if (targetPt) {
        onSeekToSeconds(targetPt.timeSeconds);
      }
    }
  };

  const applyCustomHz = (rawHz: number) => {
    const clamped = Math.max(
      SPECTROMETER_MIN_HZ,
      Math.min(SPECTROMETER_MAX_HZ, Math.round(rawHz * 10) / 10),
    );
    setTargetHz(clamped);
    setHzInput(String(clamped));
    setActiveLens('customHz');
  };

  const handleCustomHzSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const parsed = Number.parseFloat(hzInput.replace(',', '.'));
    if (Number.isFinite(parsed)) {
      applyCustomHz(parsed);
    } else {
      setHzInput(String(targetHz));
    }
  };

  if (chartData.length === 0) {
    return null;
  }

  const activeRangeDescriptor =
    activeLens === 'customHz'
      ? `${customHzSeries.measuredHz.toFixed(1)} Hz (${freqToMusicalNote(customHzSeries.measuredHz)})`
      : currentLensMeta.rangeText;

  return (
    <section
      aria-label="Curva Temporal de Energy Level e Frequência em Hertz"
      className="tactical-border w-full bg-[#0a0a0a] p-4 sm:p-5 flex flex-col gap-4"
    >
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 border-b border-[#1d2128] pb-3.5">
        <div>
          <h2 className="font-display text-lg sm:text-xl tracking-widest text-[#e5e7eb] uppercase m-0">
            Curva de Intensidade · Energy Level & Hertz
          </h2>
          <p className="font-mono text-[11px] text-[#8b939e] mt-1 tabular-nums">
            Sincronizada com a Waveform
            <span className="mx-1.5" aria-hidden="true">·</span>
            Lente ativa: {activeRangeDescriptor}
            <span className="mx-1.5" aria-hidden="true">·</span>
            Pico {summaryStats.peakEnergy.toFixed(1)} em {formatAxisClock(summaryStats.peakTimeSec)}
            <span className="mx-1.5" aria-hidden="true">·</span>
            Média {summaryStats.avgEnergy.toFixed(1)}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowDominantHzLine((prev) => !prev)}
          className={`min-h-[44px] sm:min-h-[36px] px-3.5 py-1.5 font-mono text-[11px] border whitespace-nowrap shrink-0 inline-flex items-center gap-2 transition-all active:scale-95 cursor-pointer ${
            showDominantHzLine
              ? 'border-[#22d3ee]/70 bg-[#0e1b22] text-[#67e8f9] font-semibold'
              : 'border-[#252a33] bg-[#0f1217] text-[#8b939e] hover:text-white'
          }`}
        >
          <Activity className="w-3.5 h-3.5 shrink-0" />
          Traço Hz Dominante (15–2200 Hz)
        </button>
      </div>

      {/* Frequency Lens Filter Bar */}
      <div className="flex flex-wrap items-center gap-1.5">
        {LENS_OPTIONS.map((lens) => {
          const isSelected = activeLens === lens.id;
          return (
            <button
              key={lens.id}
              type="button"
              onClick={() => setActiveLens(lens.id)}
              className={`min-h-[44px] sm:min-h-[36px] px-3 py-1.5 font-mono text-[11px] border whitespace-nowrap shrink-0 inline-flex items-center gap-2 transition-all active:scale-95 cursor-pointer ${
                isSelected
                  ? 'border-[#c9813a] bg-[#c9813a]/15 text-white font-bold'
                  : 'border-[#252a33] bg-[#0f1217] text-[#9ca3af] hover:border-[#4b5563] hover:text-white'
              }`}
            >
              <span
                className="w-2 h-2 inline-block shrink-0"
                style={{ backgroundColor: lens.stroke }}
                aria-hidden="true"
              />
              {lens.label}
            </button>
          );
        })}
      </div>

      {/* Custom Single-Hertz Target Selector (15 Hz – 2200 Hz) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-[#0d1016] border border-[#1d2128] p-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-[10px] text-[#8b939e] uppercase mr-1">
            Alvo Hertz Direto:
          </span>
          {QUICK_HZ_TARGETS.map((hz) => {
            const isActiveTarget =
              activeLens === 'customHz' && Math.abs(targetHz - hz) < 0.4;
            return (
              <button
                key={hz}
                type="button"
                onClick={() => applyCustomHz(hz)}
                className={`min-h-[40px] sm:min-h-[32px] px-2.5 py-1 font-mono text-[11px] border tabular-nums whitespace-nowrap shrink-0 transition-all active:scale-95 cursor-pointer ${
                  isActiveTarget
                    ? 'border-[#22d3ee] bg-[#22d3ee]/15 text-[#67e8f9] font-bold'
                    : 'border-[#252a33] bg-[#090b10] text-[#9ca3af] hover:border-[#475569] hover:text-white'
                }`}
              >
                {hz} Hz
              </button>
            );
          })}
        </div>

        <form onSubmit={handleCustomHzSubmit} className="flex items-center gap-1.5 shrink-0">
          <label htmlFor="custom-hz-energy-input" className="sr-only">
            Frequência alvo em Hertz (15 a 2200 Hz)
          </label>
          <input
            id="custom-hz-energy-input"
            type="number"
            min={SPECTROMETER_MIN_HZ}
            max={SPECTROMETER_MAX_HZ}
            step="0.5"
            value={hzInput}
            onChange={(e) => setHzInput(e.target.value)}
            className="min-h-[40px] sm:min-h-[32px] w-24 px-2.5 py-1 bg-[#080a0e] border border-[#2a303c] font-mono text-xs text-white tabular-nums focus:outline-none focus:border-[#22d3ee]"
          />
          <button
            type="submit"
            className="min-h-[40px] sm:min-h-[32px] px-3 py-1 bg-[#161b24] border border-[#2f3746] hover:border-[#22d3ee] text-[#e5e7eb] font-mono text-[11px] whitespace-nowrap transition-all active:scale-95 cursor-pointer"
          >
            Fixar Hz
          </button>
        </form>
      </div>

      {/* Synchronized Playhead Telemetry HUD */}
      {livePoint && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 bg-[#0d1016] border border-[#1f242d] px-3 py-2.5 font-mono tabular-nums">
          <div>
            <span className="text-[10px] text-[#737b86] block uppercase">Playhead Sinc.</span>
            <span className="text-sm font-bold text-white inline-flex items-center gap-1.5">
              <Crosshair className="w-3.5 h-3.5 text-[#c9813a]" />
              {formatPreciseClock(liveTimeSec)}
            </span>
          </div>

          <div>
            <span className="text-[10px] text-[#737b86] block uppercase">Energy Level</span>
            <span
              className="text-sm font-bold"
              style={{ color: currentLensMeta.stroke }}
            >
              {livePoint.energyLevel.toFixed(1)} <span className="text-[10px] text-[#737b86]">/ 100</span>
            </span>
          </div>

          <div>
            <span className="text-[10px] text-[#737b86] block uppercase">Potência Banda</span>
            <span className="text-sm font-semibold text-[#d1d5db]">
              {livePoint.levelDb.toFixed(1)} dBFS
            </span>
          </div>

          <div>
            <span className="text-[10px] text-[#737b86] block uppercase">Hertz Dominante</span>
            <span className="text-sm font-bold text-[#22d3ee]">
              {livePoint.dominantHz.toFixed(1)} Hz
            </span>
          </div>

          <div className="col-span-2 sm:col-span-1">
            <span className="text-[10px] text-[#737b86] block uppercase">Nota · Seção</span>
            <span className="text-xs font-semibold text-[#e5e7eb] truncate block">
              {livePoint.dominantNote}
              {livePoint.sectionName ? ` · ${livePoint.sectionName}` : ''}
            </span>
          </div>
        </div>
      )}

      {/* Recharts Synchronized Time-Series Line Chart */}
      <div className="w-full bg-[#07090d] border border-[#1f242d] pt-3 pr-2 pb-1 pl-0">
        <div className="px-4 pb-2 flex items-center justify-between text-[10px] font-mono text-[#737b86]">
          <span>Clique em qualquer ponto da curva para saltar na Waveform</span>
          <span className="tabular-nums">0:00 → {formatAxisClock(data.durationSeconds)}</span>
        </div>

        <div className="w-full h-[250px] cursor-crosshair select-none">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={chartData}
              margin={{ top: 8, right: showDominantHzLine ? 8 : 16, left: -12, bottom: 4 }}
              onClick={handleChartClick}
            >
              <defs>
                <linearGradient id="bsEnergyAreaFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={currentLensMeta.stroke} stopOpacity={0.32} />
                  <stop offset="100%" stopColor={currentLensMeta.stroke} stopOpacity={0.02} />
                </linearGradient>
              </defs>

              <CartesianGrid
                stroke="rgba(255, 255, 255, 0.06)"
                strokeDasharray="3 3"
                vertical={false}
              />

              {/* Structural Section Overlays */}
              {structureData &&
                structureData.map((sec, idx) => (
                  <ReferenceArea
                    key={`${sec.section}-${sec.start_time_seconds}-${idx}`}
                    yAxisId="energy"
                    x1={sec.start_time_seconds}
                    x2={sec.end_time_seconds}
                    fill={idx % 2 === 0 ? 'rgba(201, 129, 58, 0.06)' : 'rgba(255, 255, 255, 0.015)'}
                    stroke="rgba(201, 129, 58, 0.16)"
                    strokeOpacity={0.6}
                  />
                ))}

              <XAxis
                dataKey="timeSeconds"
                type="number"
                domain={[0, Math.max(1, data.durationSeconds)]}
                tickFormatter={formatAxisClock}
                stroke="#475569"
                tick={{ fill: '#8b939e', fontSize: 10, fontFamily: 'monospace' }}
                minTickGap={36}
              />

              <YAxis
                yAxisId="energy"
                domain={[0, 100]}
                ticks={[0, 25, 50, 75, 100]}
                stroke="#475569"
                tick={{ fill: '#9ca3af', fontSize: 10, fontFamily: 'monospace' }}
              />

              {showDominantHzLine && (
                <YAxis
                  yAxisId="hz"
                  orientation="right"
                  domain={[SPECTROMETER_MIN_HZ, SPECTROMETER_MAX_HZ]}
                  ticks={[15, 100, 500, 1000, 1600, 2200]}
                  tickFormatter={(v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${v}`)}
                  stroke="#155e75"
                  tick={{ fill: '#22d3ee', fontSize: 10, fontFamily: 'monospace' }}
                  width={44}
                />
              )}

              <Tooltip
                content={renderCustomTooltip}
                isAnimationActive={false}
                cursor={{ stroke: 'rgba(226, 232, 240, 0.45)', strokeWidth: 1 }}
              />

              {/* 1.1.1 First Downbeat Marker */}
              {typeof firstDownbeatSeconds === 'number' && firstDownbeatSeconds >= 0 && (
                <ReferenceLine
                  yAxisId="energy"
                  x={firstDownbeatSeconds}
                  stroke="#c9813a"
                  strokeDasharray="3 3"
                  strokeWidth={1.2}
                />
              )}

              {/* Live Waveform Playhead Cursor */}
              <ReferenceLine
                yAxisId="energy"
                x={Math.max(0, Math.min(data.durationSeconds, liveTimeSec))}
                stroke="#ffffff"
                strokeWidth={1.6}
              />

              {/* Subtle Energy Level Area Shading */}
              <Area
                yAxisId="energy"
                type="monotone"
                dataKey="energyLevel"
                stroke="none"
                fill="url(#bsEnergyAreaFill)"
                isAnimationActive={false}
              />

              {/* Optional Dominant Hertz (Hz) Trajectory Line */}
              {showDominantHzLine && (
                <Line
                  yAxisId="hz"
                  type="monotone"
                  dataKey="dominantHz"
                  name="Frequência Dominante (Hz)"
                  stroke="#22d3ee"
                  strokeWidth={1.25}
                  strokeOpacity={0.78}
                  dot={false}
                  activeDot={{ r: 3.5, fill: '#22d3ee', stroke: '#07090d', strokeWidth: 1 }}
                  isAnimationActive={false}
                />
              )}

              {/* Primary Energy Level Time-Series Line */}
              <Line
                yAxisId="energy"
                type="monotone"
                dataKey="energyLevel"
                name="Energy Level"
                stroke={currentLensMeta.stroke}
                strokeWidth={2}
                dot={false}
                activeDot={{
                  r: 4.5,
                  fill: currentLensMeta.stroke,
                  stroke: '#ffffff',
                  strokeWidth: 1.5,
                }}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
    </section>
  );
}
