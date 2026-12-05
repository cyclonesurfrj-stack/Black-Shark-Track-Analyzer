import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Square,
  RotateCcw,
  Headphones,
  Layers,
  Volume2,
  VolumeX,
  Sliders,
  AlertTriangle,
} from 'lucide-react';
import {
  TopEndAuditAudioEngine,
  computeNormalizedDeckBpm,
  type Deck3ConnectionStatus,
  type TopEndPresetId,
} from '../services/topEndAuditAudioEngine';

export type Deck3ListenMode = 'overlay' | 'solo' | 'bypass';

interface TopEndAuditPanelProps {
  baseBpm: number | null;
  trackPlaybackRate: number;
  isMainTrackPlaying: boolean;
  onRequestMainTrackTransport: (action: 'play' | 'pause') => void;
  onRequestMainTrackMute: (muted: boolean) => void;
}

interface PresetOption {
  id: TopEndPresetId;
  label: string;
  bandHint: string;
}

const PRESET_OPTIONS: readonly PresetOption[] = [
  { id: 'hats', label: 'Hats & Shakers', bandHint: '4 kHz – 14 kHz' },
  { id: 'rides', label: 'Rides Metálicos', bandHint: '2.5 kHz – 12 kHz' },
  { id: 'stabs', label: 'Stabs Mid-High', bandHint: '650 Hz – 4.5 kHz' },
  { id: 'textures', label: 'Texturas & Air', bandHint: '6 kHz – 16 kHz' },
] as const;

export function TopEndAuditPanel({
  baseBpm,
  trackPlaybackRate,
  isMainTrackPlaying,
  onRequestMainTrackTransport,
  onRequestMainTrackMute,
}: TopEndAuditPanelProps) {
  const [status, setStatus] = useState<Deck3ConnectionStatus>('idle');
  const [appliedServerBpm, setAppliedServerBpm] = useState<number | null>(null);
  const [listenMode, setListenMode] = useState<Deck3ListenMode>('overlay');
  const [activePresets, setActivePresets] = useState<TopEndPresetId[]>(['hats', 'rides']);
  const [density, setDensity] = useState<number>(0.55);
  const [brightness, setBrightness] = useState<number>(0.72);
  const [deckGain, setDeckGain] = useState<number>(0.8);
  const [safetyHpf, setSafetyHpf] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);
  const [meterState, setMeterState] = useState<{ left: number; right: number; db: number }>({
    left: 0,
    right: 0,
    db: -60,
  });

  const engineRef = useRef<TopEndAuditAudioEngine | null>(null);
  const statusRef = useRef<Deck3ConnectionStatus>('idle');
  const listenModeRef = useRef<Deck3ListenMode>('overlay');
  const lastSentBpmRef = useRef<number | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const wasMainPlayingRef = useRef<boolean>(isMainTrackPlaying);

  const effectiveTrackBpm = useMemo(() => {
    if (typeof baseBpm !== 'number' || !Number.isFinite(baseBpm) || baseBpm <= 0) {
      return null;
    }
    return baseBpm * trackPlaybackRate;
  }, [baseBpm, trackPlaybackRate]);

  const bpmInfo = useMemo(
    () => computeNormalizedDeckBpm(effectiveTrackBpm),
    [effectiveTrackBpm],
  );

  // Instantiate and clean up real-time audio engine
  useEffect(() => {
    const engine = new TopEndAuditAudioEngine({
      onStatusChange: (nextStatus, serverBpm) => {
        statusRef.current = nextStatus;
        setStatus(nextStatus);
        if (typeof serverBpm === 'number') {
          setAppliedServerBpm(serverBpm);
        }
        if (nextStatus === 'idle' || nextStatus === 'error') {
          onRequestMainTrackMute(false);
        }
      },
      onError: (msg) => {
        setErrorMsg(msg);
      },
      onWarning: (msg) => {
        setWarningMsg(msg);
      },
    });
    engineRef.current = engine;

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      onRequestMainTrackMute(false);
      engine.destroy();
      engineRef.current = null;
    };
  }, [onRequestMainTrackMute]);

  // Keep local GainNode and Bypass synced in 0 ms
  useEffect(() => {
    engineRef.current?.setGain(deckGain);
  }, [deckGain]);

  useEffect(() => {
    engineRef.current?.setBypass(listenMode === 'bypass');
  }, [listenMode]);

  useEffect(() => {
    engineRef.current?.setSafetyHighPass(safetyHpf);
  }, [safetyHpf]);

  // Synchronize main track mute state when toggling between Mix 3 Decks, Solo Deck 3, and Bypass
  useEffect(() => {
    listenModeRef.current = listenMode;
    const isDeckActive = status === 'streaming' || status === 'connecting';
    if (isDeckActive && listenMode === 'solo') {
      onRequestMainTrackMute(true);
    } else {
      onRequestMainTrackMute(false);
    }
  }, [listenMode, status, onRequestMainTrackMute]);

  // Lockstep pause: if producer pauses main track while in Overlay mode, pause Deck 3 automatically
  useEffect(() => {
    const wasPlaying = wasMainPlayingRef.current;
    wasMainPlayingRef.current = isMainTrackPlaying;

    if (
      wasPlaying &&
      !isMainTrackPlaying &&
      listenModeRef.current === 'overlay' &&
      statusRef.current === 'streaming'
    ) {
      engineRef.current?.pause();
    }
  }, [isMainTrackPlaying]);

  // Live parameter & BPM steering with short debounce
  useEffect(() => {
    if (statusRef.current !== 'streaming' && statusRef.current !== 'paused') {
      return;
    }

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = window.setTimeout(() => {
      const prevBpm = lastSentBpmRef.current;
      const bpmChanged = prevBpm !== null && Math.abs(prevBpm - bpmInfo.targetBpm) >= 1;
      lastSentBpmRef.current = bpmInfo.targetBpm;

      engineRef.current?.updateParams(
        {
          bpm: bpmInfo.targetBpm,
          density,
          brightness,
          presets: activePresets,
        },
        bpmChanged,
      );
    }, 130);

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, [bpmInfo.targetBpm, density, brightness, activePresets]);

  // Real-time stereo level meter loop while streaming
  useEffect(() => {
    if (status !== 'streaming') {
      return;
    }

    let rafId = 0;
    let lastTick = 0;

    const tick = (now: number) => {
      if (now - lastTick >= 50 && engineRef.current) {
        lastTick = now;
        const snap = engineRef.current.readLevels();
        setMeterState({
          left: Math.round(snap.peakLeft * 100),
          right: Math.round(snap.peakRight * 100),
          db: snap.rmsDb,
        });
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [status]);

  const handleTogglePlayPause = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;

    setErrorMsg(null);
    setWarningMsg(null);

    if (status === 'streaming' || status === 'connecting') {
      engine.pause();
      onRequestMainTrackMute(false);
      return;
    }

    if (status === 'paused') {
      engine.resume();
      if (listenMode === 'solo') {
        onRequestMainTrackMute(true);
      } else {
        onRequestMainTrackMute(false);
        if (!isMainTrackPlaying) {
          onRequestMainTrackTransport('play');
        }
      }
      return;
    }

    lastSentBpmRef.current = bpmInfo.targetBpm;
    void engine.start({
      bpm: bpmInfo.targetBpm,
      density,
      brightness,
      presets: activePresets,
    });

    if (listenMode === 'solo') {
      onRequestMainTrackMute(true);
    } else {
      onRequestMainTrackMute(false);
      if (!isMainTrackPlaying) {
        onRequestMainTrackTransport('play');
      }
    }
  }, [
    status,
    listenMode,
    isMainTrackPlaying,
    bpmInfo.targetBpm,
    density,
    brightness,
    activePresets,
    onRequestMainTrackMute,
    onRequestMainTrackTransport,
  ]);

  const handleStop = useCallback(() => {
    engineRef.current?.stop();
    onRequestMainTrackMute(false);
  }, [onRequestMainTrackMute]);

  const handleResetPattern = useCallback(() => {
    engineRef.current?.resetPattern();
  }, []);

  const handleSelectMode = useCallback(
    (nextMode: Deck3ListenMode) => {
      setListenMode(nextMode);
      if (
        nextMode === 'overlay' &&
        statusRef.current === 'streaming' &&
        !isMainTrackPlaying
      ) {
        onRequestMainTrackTransport('play');
      }
    },
    [isMainTrackPlaying, onRequestMainTrackTransport],
  );

  const togglePreset = (presetId: TopEndPresetId) => {
    setActivePresets((prev) => {
      if (prev.includes(presetId)) {
        if (prev.length === 1) {
          return prev;
        }
        return prev.filter((id) => id !== presetId);
      }
      return [...prev, presetId];
    });
  };

  const isRunning = status === 'streaming' || status === 'connecting';
  const displayMeter = status === 'streaming' ? meterState : { left: 0, right: 0, db: -60 };

  const statusLabel =
    status === 'connecting'
      ? 'Sincronizando Deck 3...'
      : status === 'streaming'
        ? listenMode === 'solo'
          ? 'Em Execução · Solo Deck 3'
          : listenMode === 'bypass'
            ? 'Em Execução · Bypass (Faixa Pura)'
            : 'Em Execução · Mix 3 Decks'
        : status === 'paused'
          ? 'Em Pausa'
          : status === 'error'
            ? 'Falha na Sessão'
            : 'Pronto para Auditoria';

  return (
    <section
      aria-label="Auditoria de Espaço para Top-End e Percussão"
      className="tactical-border w-full p-4 bg-[#0a0a0a]"
    >
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#1a1a1a] pb-3 mb-3.5">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-[#8b939e]">
            <span className="text-[#c9813a] font-bold tracking-tighter">BLACK SHARK</span>
            <span aria-hidden="true">·</span>
            <span>DECK 3 AUDIT</span>
            <span aria-hidden="true">·</span>
            <span className="text-[#e5e7eb]">Sub/Bass Mutado (100%)</span>
          </div>
          <h2 className="font-display text-lg tracking-widest text-[#cfcfcf] uppercase m-0 mt-0.5">
            Auditoria de Espaço · Top-End & Percussão (Mix 3 Decks)
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-[#9a9a9a] tabular-nums">
          <span>
            BPM Alvo:{' '}
            <strong className="text-[#c9813a]">
              {appliedServerBpm ?? bpmInfo.targetBpm} BPM
            </strong>
            {bpmInfo.ratioLabel !== '1x' ? ` (${bpmInfo.ratioLabel})` : ''}
          </span>
          <span aria-hidden="true">·</span>
          <span>48 kHz Estéreo</span>
          <span aria-hidden="true">·</span>
          <span
            className={
              status === 'streaming'
                ? 'text-emerald-400 font-bold'
                : status === 'connecting'
                  ? 'text-[#c9813a] font-bold'
                  : status === 'error'
                    ? 'text-red-400 font-bold'
                    : 'text-[#cfcfcf]'
            }
          >
            {statusLabel}
          </span>
        </div>
      </div>

      {/* Primary Transport + Listen Mode Bar (Overlay vs Solo vs Bypass A/B) */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-[#0e1117] border border-[#1d222c] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleTogglePlayPause}
            className={`min-h-[48px] px-4 py-2 font-mono text-xs font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-transform active:scale-95 cursor-pointer border ${
              isRunning
                ? 'bg-[#ff5500] border-[#ff5500] text-black hover:bg-[#ff7733]'
                : 'bg-[#c9813a] border-[#c9813a] text-black hover:bg-white'
            }`}
          >
            {isRunning ? (
              <>
                <Pause className="w-4 h-4 fill-current shrink-0" />
                <span>
                  {status === 'connecting' ? 'Conectando...' : 'Pausar Deck 3'}
                </span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4 fill-current shrink-0" />
                <span>
                  {status === 'paused'
                    ? 'Retomar Auditoria'
                    : listenMode === 'solo'
                      ? 'Iniciar Solo Deck 3'
                      : 'Ouvir Sobre a Faixa'}
                </span>
              </>
            )}
          </button>

          {(status === 'streaming' || status === 'paused' || status === 'connecting') && (
            <>
              <button
                type="button"
                onClick={handleResetPattern}
                title="Gerar nova variação rítmica mantendo o BPM e as camadas"
                className="min-h-[48px] px-3 py-2 font-mono text-[11px] bg-[#141821] border border-[#2a3140] text-[#cfcfcf] hover:border-[#c9813a] hover:text-[#c9813a] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-transform active:scale-95 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>Novo Padrão</span>
              </button>

              <button
                type="button"
                onClick={handleStop}
                aria-label="Encerrar sessão do Deck 3"
                className="min-h-[48px] px-3 py-2 font-mono text-[11px] bg-[#181212] border border-red-900/60 text-red-300 hover:bg-red-950 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-transform active:scale-95 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current shrink-0" />
                <span>Parar</span>
              </button>
            </>
          )}
        </div>

        {/* Segmented A/B/C Listen Mode Controls */}
        <div
          role="group"
          aria-label="Modo de escuta do Deck 3"
          className="grid grid-cols-3 sm:inline-flex items-center gap-1 bg-[#080a0e] p-1 border border-[#1f2633]"
        >
          <button
            type="button"
            onClick={() => handleSelectMode('overlay')}
            className={`min-h-[44px] sm:min-h-[36px] px-3 py-1.5 font-mono text-[11px] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-transform active:scale-95 cursor-pointer ${
              listenMode === 'overlay'
                ? 'bg-[#c9813a] text-black font-bold'
                : 'text-[#cbd5e1] hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span>Sobreposto</span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectMode('solo')}
            className={`min-h-[44px] sm:min-h-[36px] px-3 py-1.5 font-mono text-[11px] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-transform active:scale-95 cursor-pointer ${
              listenMode === 'solo'
                ? 'bg-[#ff5500] text-black font-bold'
                : 'text-[#cbd5e1] hover:text-white'
            }`}
          >
            <Headphones className="w-3.5 h-3.5 shrink-0" />
            <span>Solo Deck 3</span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectMode('bypass')}
            className={`min-h-[44px] sm:min-h-[36px] px-3 py-1.5 font-mono text-[11px] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-transform active:scale-95 cursor-pointer ${
              listenMode === 'bypass'
                ? 'bg-[#e5e7eb] text-black font-bold'
                : 'text-[#cbd5e1] hover:text-white'
            }`}
          >
            <VolumeX className="w-3.5 h-3.5 shrink-0" />
            <span>Faixa Pura</span>
          </button>
        </div>
      </div>

      {/* Quick Upper-Layer Presets */}
      <div className="mt-3.5">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="font-mono text-[11px] text-[#cfcfcf]">
            Camadas Superiores Ativas (combine 1 a 4 elementos sem grave):
          </span>
          <button
            type="button"
            onClick={() => setSafetyHpf((prev) => !prev)}
            className={`min-h-[44px] sm:min-h-[30px] px-2.5 py-1 font-mono text-[10px] border whitespace-nowrap shrink-0 transition-transform active:scale-95 cursor-pointer ${
              safetyHpf
                ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-300'
                : 'border-[#2a3140] bg-[#10131a] text-[#94a3b8]'
            }`}
          >
            {safetyHpf ? 'Corte Auxiliar 160 Hz: Ativo' : 'Corte Auxiliar 160 Hz: Off'}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {PRESET_OPTIONS.map((preset) => {
            const isSelected = activePresets.includes(preset.id);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => togglePreset(preset.id)}
                aria-pressed={isSelected}
                className={`min-h-[48px] px-3 py-2 text-left border transition-transform active:scale-95 cursor-pointer flex flex-col justify-center ${
                  isSelected
                    ? 'bg-[#1a140d] border-[#c9813a] text-[#f3f4f6]'
                    : 'bg-[#0e1117] border-[#1f2633] text-[#8b939e] hover:border-[#3b4659] hover:text-[#cfcfcf]'
                }`}
              >
                <span className="font-mono text-xs font-bold whitespace-nowrap truncate">
                  {preset.label}
                </span>
                <span className="font-mono text-[10px] text-[#9a9a9a] tabular-nums whitespace-nowrap mt-0.5">
                  {preset.bandHint}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Real-time Density, Brightness & Deck 3 Gain Sliders */}
      <div className="mt-3.5 grid grid-cols-1 md:grid-cols-3 gap-3 bg-[#0e1117] border border-[#1d222c] p-3">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between font-mono text-[11px]">
            <label htmlFor="deck3-density-slider" className="text-[#cfcfcf] inline-flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-[#c9813a] shrink-0" />
              <span>Densidade Rítmica</span>
            </label>
            <span className="text-[#c9813a] font-bold tabular-nums">
              {Math.round(density * 100)}%
            </span>
          </div>
          <input
            id="deck3-density-slider"
            type="range"
            min="0.05"
            max="1"
            step="0.05"
            value={density}
            onChange={(e) => setDensity(Number.parseFloat(e.target.value))}
            className="w-full min-h-[32px] accent-[#c9813a] cursor-pointer"
          />
          <span className="font-mono text-[10px] text-[#8b939e]">
            Esparsa (minimal) → Preenchimento intenso de 3º deck
          </span>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between font-mono text-[11px]">
            <label htmlFor="deck3-brightness-slider" className="text-[#cfcfcf]">
              Brilho Espectral
            </label>
            <span className="text-[#c9813a] font-bold tabular-nums">
              {Math.round(brightness * 100)}%
            </span>
          </div>
          <input
            id="deck3-brightness-slider"
            type="range"
            min="0.1"
            max="1"
            step="0.05"
            value={brightness}
            onChange={(e) => setBrightness(Number.parseFloat(e.target.value))}
            className="w-full min-h-[32px] accent-[#c9813a] cursor-pointer"
          />
          <span className="font-mono text-[10px] text-[#8b939e]">
            Médio-agudo fechado → Presença aberta cristalina
          </span>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between font-mono text-[11px]">
            <label htmlFor="deck3-gain-slider" className="text-[#cfcfcf] inline-flex items-center gap-1.5">
              <Volume2 className="w-3.5 h-3.5 text-[#c9813a] shrink-0" />
              <span>Volume Deck 3</span>
            </label>
            <span className="text-[#e5e7eb] font-bold tabular-nums">
              {listenMode === 'bypass' ? 'Mudo (Bypass)' : `${Math.round(deckGain * 100)}%`}
            </span>
          </div>
          <input
            id="deck3-gain-slider"
            type="range"
            min="0"
            max="1.2"
            step="0.05"
            value={deckGain}
            onChange={(e) => setDeckGain(Number.parseFloat(e.target.value))}
            className="w-full min-h-[32px] accent-[#c9813a] cursor-pointer"
          />
          <span className="font-mono text-[10px] text-[#8b939e]">
            Equilíbrio de referência sobre o master da faixa
          </span>
        </div>
      </div>

      {/* Real-time Stereo Transient Headroom Meter + Audit Guidance */}
      <div className="mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2.5 border-t border-[#1a1a1a] font-mono text-[10px] text-[#9a9a9a] tabular-nums">
        <div className="flex-1 flex items-center gap-3">
          <span className="whitespace-nowrap shrink-0 text-[#cfcfcf]">Saída Deck 3:</span>
          <div className="flex-1 max-w-xs flex flex-col gap-1" aria-hidden="true">
            <div className="grid grid-cols-16 gap-0.5 h-1.5 w-full">
              {Array.from({ length: 16 }, (_, segIdx) => {
                const threshold = ((segIdx + 1) / 16) * 100;
                const lit = displayMeter.left >= threshold;
                const activeTone = segIdx >= 13 ? 'bg-[#ff5500]' : 'bg-[#c9813a]';
                return (
                  <span
                    key={`l-${segIdx}`}
                    className={`h-full ${lit ? activeTone : 'bg-[#151820]'}`}
                  />
                );
              })}
            </div>
            <div className="grid grid-cols-16 gap-0.5 h-1.5 w-full">
              {Array.from({ length: 16 }, (_, segIdx) => {
                const threshold = ((segIdx + 1) / 16) * 100;
                const lit = displayMeter.right >= threshold;
                const activeTone = segIdx >= 13 ? 'bg-[#ff5500]' : 'bg-[#c9813a]';
                return (
                  <span
                    key={`r-${segIdx}`}
                    className={`h-full ${lit ? activeTone : 'bg-[#151820]'}`}
                  />
                );
              })}
            </div>
          </div>
          <span className="whitespace-nowrap shrink-0 text-[#cfcfcf]">
            {status === 'streaming' && displayMeter.db > -59
              ? `${displayMeter.db.toFixed(1)} dBFS`
              : '— dBFS'}
          </span>
        </div>

        <p className="text-[10px] text-[#8b939e] m-0">
          Se hats/stabs sumirem ou embolarem com o vocal/synth, há excesso entre 800 Hz e 5 kHz na faixa.
        </p>
      </div>

      {warningMsg && (
        <div className="mt-3 p-2.5 bg-[#16130d] border border-yellow-600/40 font-mono text-[11px] text-yellow-200/90">
          {warningMsg}
        </div>
      )}

      {errorMsg && (
        <div className="mt-3 p-3 bg-[#1a0f0f] border border-red-900/70 flex items-start gap-2.5 font-mono text-xs text-red-300">
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}
    </section>
  );
}
