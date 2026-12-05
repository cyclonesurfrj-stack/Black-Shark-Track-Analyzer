import { useCallback, useMemo, useRef, useState } from 'react';
import { Gauge, Crosshair, Activity, RotateCcw } from 'lucide-react';
import type { DspAnalysisResult } from '../types/analysis';

interface BpmDetectorPanelProps {
  dsp: DspAnalysisResult;
  aiBpm?: number;
  onSeekToSeconds?: (seconds: number) => void;
}

type TempoMultiplier = 0.5 | 1 | 2;

function formatTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const hundredths = Math.floor((safe - Math.floor(safe)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

function formatShortTime(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function BpmDetectorPanel({
  dsp,
  aiBpm,
  onSeekToSeconds,
}: BpmDetectorPanelProps) {
  const [multiplier, setMultiplier] = useState<TempoMultiplier>(1);
  const [tapBpm, setTapBpm] = useState<number | null>(null);
  const [tapCount, setTapCount] = useState(0);
  const tapTimestampsRef = useRef<number[]>([]);

  const displayedBpm = useMemo(() => {
    return Math.round(dsp.bpm * multiplier * 100) / 100;
  }, [dsp.bpm, multiplier]);

  const handleTap = useCallback(() => {
    const now = performance.now();
    const prev = tapTimestampsRef.current;

    // Reset tap window if gap > 2.2 seconds
    if (prev.length > 0 && now - prev[prev.length - 1] > 2200) {
      tapTimestampsRef.current = [now];
      setTapCount(1);
      setTapBpm(null);
      return;
    }

    const updated = [...prev, now].slice(-12);
    tapTimestampsRef.current = updated;
    setTapCount(updated.length);

    if (updated.length >= 2) {
      let sumIntervals = 0;
      for (let i = 1; i < updated.length; i++) {
        sumIntervals += updated[i] - updated[i - 1];
      }
      const avgMs = sumIntervals / (updated.length - 1);
      if (avgMs > 180) {
        setTapBpm(Math.round((60000 / avgMs) * 100) / 100);
      }
    }
  }, []);

  const handleResetTap = useCallback(() => {
    tapTimestampsRef.current = [];
    setTapBpm(null);
    setTapCount(0);
  }, []);

  const stabilityTone =
    dsp.stabilityClass === 'Estático / Quantizado'
      ? 'text-green-400 border-green-500/40'
      : dsp.stabilityClass === 'Deriva Leve'
        ? 'text-yellow-400 border-yellow-500/40'
        : 'text-red-400 border-red-500/40';

  const monoTone =
    dsp.monoCompatibility === 'Ótima'
      ? 'text-green-400'
      : dsp.monoCompatibility === 'Atenção'
        ? 'text-yellow-400'
        : 'text-red-400';

  // Build SVG polyline coordinates for Tempo Drift curve
  const driftChart = useMemo(() => {
    const points = dsp.tempoCurve;
    if (points.length === 0) return null;

    const width = 320;
    const height = 64;
    const padX = 8;
    const padY = 10;
    const minVal = Math.min(dsp.minSegmentBpm, dsp.bpm) - 1;
    const maxVal = Math.max(dsp.maxSegmentBpm, dsp.bpm) + 1;
    const range = Math.max(0.5, maxVal - minVal);

    const coords = points.map((pt, idx) => {
      const x =
        points.length === 1
          ? width / 2
          : padX + (idx / (points.length - 1)) * (width - padX * 2);
      const y = height - padY - ((pt.bpm - minVal) / range) * (height - padY * 2);
      return { x, y, pt };
    });

    const refY =
      height - padY - ((dsp.bpm - minVal) / range) * (height - padY * 2);

    const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');

    return { width, height, coords, polyline, refY };
  }, [dsp]);

  const tapDelta =
    tapBpm !== null ? Math.round((tapBpm - displayedBpm) * 100) / 100 : null;

  return (
    <section className="tactical-border w-full p-5 bg-[#0a0a0a]">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#1f1f1f] pb-3 mb-4">
        <div className="flex items-center gap-2.5">
          <Gauge className="w-5 h-5 text-[#c9813a] shrink-0" />
          <h2 className="font-display text-xl tracking-widest text-[#ececec] uppercase m-0">
            Detector Cirúrgico de BPM & Telemetria DSP
          </h2>
        </div>
        <div className="flex items-center gap-2 text-[11px] font-mono text-[#9a9a9a] tabular-nums">
          <span>{dsp.sampleRate} Hz</span>
          <span aria-hidden="true">·</span>
          <span>{dsp.channels === 1 ? 'Mono' : `${dsp.channels}ch Estéreo`}</span>
          <span aria-hidden="true">·</span>
          <span>{formatShortTime(dsp.durationSeconds)}</span>
        </div>
      </div>

      {/* Primary BPM Display + Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 mb-4">
        {/* Main BPM Instrument */}
        <div className="lg:col-span-5 bg-[#121212] border border-[#262626] p-4 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-mono text-[10px] text-[#888] uppercase">
                BPM Determinístico (LPF 150Hz + Comb)
              </p>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="font-display text-5xl text-[#ececec] leading-none tabular-nums">
                  {displayedBpm.toFixed(2)}
                </span>
                <span className="font-mono text-sm text-[#c9813a] uppercase">BPM</span>
              </div>
            </div>

            <div className="text-right font-mono tabular-nums">
              <p className="text-[10px] text-[#888] uppercase">Confiança DSP</p>
              <p className="text-base text-[#c9813a] font-bold">{dsp.bpmConfidence}%</p>
              {typeof aiBpm === 'number' && (
                <p className="text-[10px] text-[#888] mt-0.5">IA: {aiBpm} BPM</p>
              )}
            </div>
          </div>

          {/* Segmented Octave Multiplier (Interactive Controls) */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#1f1f1f]">
            <div className="flex items-center gap-1 bg-[#080808] p-1 border border-[#262626]">
              {([0.5, 1, 2] as const).map((mult) => {
                const active = multiplier === mult;
                const label = mult === 0.5 ? '÷2' : mult === 1 ? '1×' : '×2';
                return (
                  <button
                    key={mult}
                    type="button"
                    onClick={() => setMultiplier(mult)}
                    className={`min-h-[36px] min-w-[44px] px-3 font-mono text-xs transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#c9813a] text-black font-bold'
                        : 'text-[#cfcfcf] hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="font-mono text-[10px] text-[#888] tabular-nums text-right">
              <span>÷2: {dsp.halfTimeBpm.toFixed(1)}</span>
              <span className="mx-1.5" aria-hidden="true">/</span>
              <span>×2: {dsp.doubleTimeBpm.toFixed(1)}</span>
              {dsp.secondaryBpm !== null && (
                <p className="mt-0.5 text-[#777]">2º Pico: {dsp.secondaryBpm.toFixed(1)} BPM</p>
              )}
            </div>
          </div>
        </div>

        {/* First Downbeat + Tap Tempo */}
        <div className="lg:col-span-3 bg-[#121212] border border-[#262626] p-4 flex flex-col justify-between gap-3">
          <div>
            <p className="font-mono text-[10px] text-[#888] uppercase">
              1º Downbeat (Kick 1.1.1)
            </p>
            <p className="font-mono text-2xl text-[#ececec] tabular-nums mt-1">
              {formatTime(dsp.firstDownbeatSeconds)}
            </p>
            {onSeekToSeconds && (
              <button
                type="button"
                onClick={() => onSeekToSeconds(dsp.firstDownbeatSeconds)}
                className="mt-2 min-h-[40px] w-full flex items-center justify-center gap-2 px-3 py-2 border border-[#c9813a] text-[#c9813a] hover:bg-[#c9813a] hover:text-black font-mono text-[11px] uppercase transition-colors cursor-pointer whitespace-nowrap"
              >
                <Crosshair className="w-3.5 h-3.5 shrink-0" />
                <span>Saltar para 1º Kick</span>
              </button>
            )}
          </div>

          <div className="pt-3 border-t border-[#1f1f1f]">
            <div className="flex items-center justify-between mb-1.5">
              <p className="font-mono text-[10px] text-[#888] uppercase">
                Aferição Tap Tempo
              </p>
              {tapCount > 0 && (
                <button
                  type="button"
                  onClick={handleResetTap}
                  aria-label="Resetar Tap Tempo"
                  className="text-[#888] hover:text-[#c9813a] p-1 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={handleTap}
              className="min-h-[44px] w-full bg-[#1a1a1a] hover:bg-[#242424] active:scale-[0.98] border border-[#333] hover:border-[#c9813a] text-[#ececec] font-mono text-xs uppercase transition-all cursor-pointer tabular-nums"
            >
              {tapBpm !== null
                ? `TAP: ${tapBpm.toFixed(2)} BPM`
                : tapCount === 1
                  ? 'TOQUE NO PRÓXIMO TEMPO...'
                  : 'TAP TEMPO MANUAL'}
            </button>
            {tapDelta !== null && (
              <p className="font-mono text-[10px] text-[#9a9a9a] mt-1 tabular-nums">
                Desvio vs DSP: {tapDelta >= 0 ? `+${tapDelta.toFixed(2)}` : tapDelta.toFixed(2)} BPM ({tapCount} toques)
              </p>
            )}
          </div>
        </div>

        {/* Tempo Drift Scanner */}
        <div className="lg:col-span-4 bg-[#121212] border border-[#262626] p-4 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-mono text-[10px] text-[#888] uppercase">
                Scanner de Deriva (Tempo Drift)
              </p>
              <p className={`font-mono text-sm font-bold mt-1 ${stabilityTone.split(' ')[0]}`}>
                {dsp.stabilityClass}
              </p>
            </div>
            <div className="text-right font-mono text-[10px] text-[#9a9a9a] tabular-nums">
              <p>Desvio: ±{dsp.driftBpm.toFixed(2)} BPM</p>
              <p className="text-[#777]">
                {dsp.minSegmentBpm.toFixed(1)} – {dsp.maxSegmentBpm.toFixed(1)}
              </p>
            </div>
          </div>

          {driftChart && (
            <div className="bg-[#080808] border border-[#1f1f1f] p-2">
              <svg
                viewBox={`0 0 ${driftChart.width} ${driftChart.height}`}
                className="w-full h-16 overflow-visible"
                role="img"
                aria-label="Curva de estabilidade de BPM ao longo da faixa"
              >
                <line
                  x1={0}
                  y1={driftChart.refY}
                  x2={driftChart.width}
                  y2={driftChart.refY}
                  stroke="#333"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                {driftChart.coords.length > 1 && (
                  <polyline
                    fill="none"
                    stroke="#c9813a"
                    strokeWidth="2"
                    points={driftChart.polyline}
                  />
                )}
                {driftChart.coords.map((c, idx) => (
                  <circle
                    key={idx}
                    cx={c.x}
                    cy={c.y}
                    r="2.8"
                    fill="#ececec"
                    stroke="#c9813a"
                    strokeWidth="1.2"
                  >
                    <title>
                      {`${formatShortTime(c.pt.startSeconds)}–${formatShortTime(c.pt.endSeconds)}: ${c.pt.bpm.toFixed(2)} BPM`}
                    </title>
                  </circle>
                ))}
              </svg>
              <div className="flex justify-between font-mono text-[9px] text-[#777] mt-1 tabular-nums">
                <span>Início</span>
                <span>Linha pontilhada = {dsp.bpm.toFixed(1)} BPM</span>
                <span>Fim</span>
              </div>
            </div>
          )}

          <p className="font-mono text-[10px] text-[#888] leading-snug">
            {dsp.stabilityClass === 'Estático / Quantizado'
              ? 'Grid travado em estúdio: seguro para Sync / Quantize em CDJ e Rekordbox.'
              : dsp.stabilityClass === 'Deriva Leve'
                ? 'Micro-oscilações de andamento detectadas: monitore o jog wheel em transições longas.'
                : 'Andamento orgânico/variável: prefira beatmatching manual sem trava de Sync.'}
          </p>
        </div>
      </div>

      {/* Physical Acoustic Telemetry Strip */}
      <div className="border-t border-[#1f1f1f] pt-4">
        <div className="flex items-center gap-2 mb-3">
          <Activity className="w-4 h-4 text-[#c9813a]" />
          <h3 className="font-mono text-xs text-[#cfcfcf] uppercase">
            Medições Acústicas Físicas (PCM Web Audio)
          </h3>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-3 font-mono tabular-nums">
          <div className="bg-[#121212] border border-[#262626] p-3">
            <p className="text-[10px] text-[#888] uppercase">LUFS Integrado Est.</p>
            <p className="text-lg text-[#ececec] font-bold mt-0.5">
              {dsp.estimatedLufs.toFixed(1)} <span className="text-xs text-[#c9813a]">LUFS</span>
            </p>
          </div>

          <div className="bg-[#121212] border border-[#262626] p-3">
            <p className="text-[10px] text-[#888] uppercase">True Peak</p>
            <p
              className={`text-lg font-bold mt-0.5 ${
                dsp.peakDbfs > -0.2 ? 'text-red-400' : 'text-[#ececec]'
              }`}
            >
              {dsp.peakDbfs.toFixed(2)} <span className="text-xs text-[#888]">dBFS</span>
            </p>
          </div>

          <div className="bg-[#121212] border border-[#262626] p-3">
            <p className="text-[10px] text-[#888] uppercase">Crest Factor (Dinâmica)</p>
            <p className="text-lg text-[#ececec] font-bold mt-0.5">
              {dsp.crestFactorDb.toFixed(1)} <span className="text-xs text-[#888]">dB</span>
            </p>
          </div>

          <div className="bg-[#121212] border border-[#262626] p-3">
            <p className="text-[10px] text-[#888] uppercase">Fase Estéreo (L/R)</p>
            <p className={`text-lg font-bold mt-0.5 ${monoTone}`}>
              {dsp.stereoCorrelation >= 0 ? `+${dsp.stereoCorrelation.toFixed(2)}` : dsp.stereoCorrelation.toFixed(2)}
              <span className="text-[10px] ml-1.5 uppercase">{dsp.monoCompatibility}</span>
            </p>
          </div>
        </div>

        {/* 3-Band Spectral Energy Distribution */}
        <div className="bg-[#121212] border border-[#262626] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-[#9a9a9a] mb-2 tabular-nums">
            <span className="uppercase text-[#cfcfcf]">Distribuição Espectral Medida</span>
            <div className="flex items-center gap-3">
              <span>Sub/Low (&lt;250Hz): <strong className="text-[#c9813a]">{dsp.spectralBalance.lowPercent}%</strong></span>
              <span>Mid (250–4kHz): <strong className="text-[#ececec]">{dsp.spectralBalance.midPercent}%</strong></span>
              <span>High/Air (&gt;4kHz): <strong className="text-[#9a9a9a]">{dsp.spectralBalance.highPercent}%</strong></span>
            </div>
          </div>
          <div className="w-full h-2.5 bg-[#080808] flex overflow-hidden border border-[#262626]">
            <div
              className="h-full bg-[#c9813a]"
              style={{ width: `${dsp.spectralBalance.lowPercent}%` }}
            />
            <div
              className="h-full bg-[#cfcfcf]"
              style={{ width: `${dsp.spectralBalance.midPercent}%` }}
            />
            <div
              className="h-full bg-[#555555]"
              style={{ width: `${dsp.spectralBalance.highPercent}%` }}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
