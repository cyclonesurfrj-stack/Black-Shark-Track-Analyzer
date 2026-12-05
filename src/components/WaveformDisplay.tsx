import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent,
} from 'react';
import { Play, Pause, Lock, Unlock } from 'lucide-react';
import type { TrackSection } from '../services/analyzerService';
import type {
  PlaybackSyncState,
  SubBassWaveformProfile,
} from '../types/analysis';
import { extractSubBassWaveformIir17Hz } from '../services/dspBpmEngine';

interface WaveformDisplayProps {
  file: File;
  waveformProfile?: SubBassWaveformProfile | null;
  dspBpm?: number | null;
  structureData?: TrackSection[] | null;
  firstDownbeatSeconds?: number | null;
  seekRequest?: { time: number; seq: number } | null;
  playbackRef?: MutableRefObject<PlaybackSyncState>;
  externalTransportCmd?: { action: 'play' | 'pause'; seq: number } | null;
  externalMuteTrack?: boolean;
  onTransportStateChange?: (state: { isPlaying: boolean; playbackRate: number }) => void;
}

const SPEED_PRESETS = [0.5, 0.75, 1.0, 1.25, 1.5] as const;

const CANVAS_HEIGHT = 104;
const TOP_BAND_PAD = 18;
const BOTTOM_PAD = 4;
const BAR_WIDTH = 3;
const BAR_GAP = 1;
const BAR_STRIDE = BAR_WIDTH + BAR_GAP;

// Confirmed Phase 1 palette: Laranja Solar Neon (#ff5500) base + tactical stem colors
const NEON_SOLAR_PLAYED = '#ff5500';
const NEON_SOLAR_UNPLAYED = 'rgba(255, 85, 0, 0.76)';
const STEM_PLAYED = '#c9813a';
const STEM_UNPLAYED = '#333333';

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const totalSec = Math.floor(seconds);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function applyAudioPitchAndRate(
  audio: HTMLAudioElement,
  rate: number,
  preservePitch: boolean,
): void {
  const safeRate = Math.max(0.5, Math.min(1.5, Math.round(rate * 100) / 100));
  const vendorAudio = audio as HTMLAudioElement & {
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  if ('preservesPitch' in audio) {
    audio.preservesPitch = preservePitch;
  }
  if ('mozPreservesPitch' in vendorAudio) {
    vendorAudio.mozPreservesPitch = preservePitch;
  }
  if ('webkitPreservesPitch' in vendorAudio) {
    vendorAudio.webkitPreservesPitch = preservePitch;
  }
  audio.defaultPlaybackRate = safeRate;
  audio.playbackRate = safeRate;
}

export function WaveformDisplay({
  file,
  waveformProfile,
  dspBpm,
  structureData,
  firstDownbeatSeconds,
  seekRequest,
  playbackRef,
  externalTransportCmd,
  externalMuteTrack,
  onTransportStateChange,
}: WaveformDisplayProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const isScrubbingRef = useRef(false);
  const hoverRatioRef = useRef<number | null>(null);
  const lastUiSyncMsRef = useRef(0);
  const playbackRateRef = useRef(1.0);
  const pitchLockRef = useRef(true);

  const [fallbackEntry, setFallbackEntry] = useState<{
    sourceFile: File;
    profile: SubBassWaveformProfile;
  } | null>(null);
  const [canvasWidth, setCanvasWidth] = useState(720);
  const [isReady, setIsReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [durationSec, setDurationSec] = useState(0);
  const [currentTimeUi, setCurrentTimeUi] = useState(0);
  const [liveSubPercent, setLiveSubPercent] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [pitchLock, setPitchLock] = useState(true);

  const activeProfile =
    waveformProfile ?? (fallbackEntry?.sourceFile === file ? fallbackEntry.profile : null);

  // Fallback decode only if parent did not supply a pre-decoded 17 Hz IIR profile
  useEffect(() => {
    if (waveformProfile) return;

    let cancelled = false;
    const win = window as Window & { webkitAudioContext?: typeof AudioContext };
    const Ctor = window.AudioContext || win.webkitAudioContext;
    if (!Ctor) return;

    const ctx = new Ctor();
    void (async () => {
      try {
        const buf = await file.arrayBuffer();
        const decoded = await ctx.decodeAudioData(buf);
        if (!cancelled) {
          setFallbackEntry({
            sourceFile: file,
            profile: extractSubBassWaveformIir17Hz(decoded),
          });
        }
      } catch {
        // Handled gracefully if audio format cannot decode
      } finally {
        try {
          await ctx.close();
        } catch {
          // Ignore closed context
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [file, waveformProfile]);

  // Observe responsive display width so columns match canvas pixel geometry 1:1
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const updateWidth = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w > 80) setCanvasWidth(w);
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Map 2048 master PCM & 17 Hz IIR peaks onto exact display column count
  const mappedColumns = useMemo(() => {
    const colCount = Math.max(32, Math.floor(canvasWidth / BAR_STRIDE));
    const colRaw = new Float32Array(colCount);
    const colSub = new Float32Array(colCount);

    if (!activeProfile || activeProfile.rawPeaks.length === 0) {
      return { colCount, colRaw, colSub };
    }

    const srcRaw = activeProfile.rawPeaks;
    const srcSub = activeProfile.subPeaks;
    const srcLen = srcRaw.length;

    for (let c = 0; c < colCount; c++) {
      const bStart = Math.floor((c * srcLen) / colCount);
      const bEnd = Math.max(bStart + 1, Math.floor(((c + 1) * srcLen) / colCount));
      let maxR = 0;
      let maxS = 0;
      for (let b = bStart; b < bEnd && b < srcLen; b++) {
        if (srcRaw[b] > maxR) maxR = srcRaw[b];
        if (srcSub[b] > maxS) maxS = srcSub[b];
      }
      colRaw[c] = maxR;
      colSub[c] = maxS;
    }

    return { colCount, colRaw, colSub };
  }, [activeProfile, canvasWidth]);

  const syncPlaybackState = useCallback(
    (timeSec: number, durSec: number, playing?: boolean, forceUi: boolean = false) => {
      if (playbackRef) {
        playbackRef.current.currentTime = timeSec;
        if (durSec > 0) {
          playbackRef.current.duration = durSec;
        }
        if (typeof playing === 'boolean') {
          playbackRef.current.isPlaying = playing;
        }
      }

      const now = performance.now();
      if (forceUi || now - lastUiSyncMsRef.current >= 80) {
        lastUiSyncMsRef.current = now;
        setCurrentTimeUi(timeSec);
        if (durSec > 0 && mappedColumns.colCount > 0) {
          const idx = Math.min(
            mappedColumns.colCount - 1,
            Math.max(0, Math.floor((timeSec / durSec) * (mappedColumns.colCount - 1))),
          );
          setLiveSubPercent(Math.round(mappedColumns.colSub[idx] * 100));
        }
      }
    },
    [playbackRef, mappedColumns],
  );

  // Set up lightweight HTML5 Audio element (zero redundant PCM decoding)
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    const audio = new Audio(objectUrl);
    audio.preload = 'auto';
    applyAudioPitchAndRate(audio, playbackRateRef.current, pitchLockRef.current);
    audioRef.current = audio;

    const handleLoadedMetadata = () => {
      applyAudioPitchAndRate(audio, playbackRateRef.current, pitchLockRef.current);
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      setDurationSec(dur);
      setIsReady(true);
      syncPlaybackState(0, dur, false, true);
    };

    const handlePlay = () => {
      applyAudioPitchAndRate(audio, playbackRateRef.current, pitchLockRef.current);
      setIsPlaying(true);
      syncPlaybackState(audio.currentTime, audio.duration || 0, true, true);
    };

    const handlePause = () => {
      setIsPlaying(false);
      syncPlaybackState(audio.currentTime, audio.duration || 0, false, true);
    };

    const handleEnded = () => {
      setIsPlaying(false);
      syncPlaybackState(audio.duration || 0, audio.duration || 0, false, true);
    };

    const handleTimeUpdate = () => {
      syncPlaybackState(audio.currentTime, audio.duration || 0);
    };

    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    audio.addEventListener('play', handlePlay);
    audio.addEventListener('pause', handlePause);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('timeupdate', handleTimeUpdate);

    return () => {
      audio.pause();
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      audio.removeEventListener('play', handlePlay);
      audio.removeEventListener('pause', handlePause);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.src = '';
      audioRef.current = null;
      URL.revokeObjectURL(objectUrl);
      if (playbackRef) {
        playbackRef.current = { currentTime: 0, duration: 0, isPlaying: false };
      }
      setIsReady(false);
      setIsPlaying(false);
      setCurrentTimeUi(0);
      setLiveSubPercent(0);
    };
  }, [file, playbackRef, syncPlaybackState]);

  // Synchronize playbackRate (0.5x–1.5x) and native preservesPitch immediately without interrupting playback
  useEffect(() => {
    playbackRateRef.current = playbackRate;
    pitchLockRef.current = pitchLock;
    if (audioRef.current) {
      applyAudioPitchAndRate(audioRef.current, playbackRate, pitchLock);
    }
  }, [playbackRate, pitchLock]);

  // Handle external seek requests (1st Kick jump, Recharts click, Spectrometer click)
  useEffect(() => {
    const audio = audioRef.current;
    if (!seekRequest || !isReady || !audio) return;
    const dur = audio.duration || activeProfile?.durationSeconds || 0;
    if (dur > 0) {
      const clampedTime = Math.max(0, Math.min(dur, seekRequest.time));
      audio.currentTime = clampedTime;
      syncPlaybackState(clampedTime, dur, true, true);
      void audio.play().catch(() => {
        // Ignore autoplay interruption if any
      });
    }
  }, [seekRequest, isReady, activeProfile, syncPlaybackState]);

  // Optional external mute hook for Deck 3 Solo mode (100% non-intrusive when omitted)
  useEffect(() => {
    if (audioRef.current && typeof externalMuteTrack === 'boolean') {
      audioRef.current.muted = externalMuteTrack;
    }
  }, [externalMuteTrack]);

  // Optional external Play/Pause trigger for Deck 3 synchronized overlay start
  useEffect(() => {
    const audio = audioRef.current;
    if (!externalTransportCmd || !isReady || !audio) return;
    if (externalTransportCmd.action === 'play' && audio.paused) {
      void audio.play().catch(() => {
        // Ignore autoplay interruption if any
      });
    } else if (externalTransportCmd.action === 'pause' && !audio.paused) {
      audio.pause();
    }
  }, [externalTransportCmd, isReady]);

  // Optional transport state notifier for Deck 3 BPM & play-state sync
  useEffect(() => {
    onTransportStateChange?.({ isPlaying, playbackRate });
  }, [isPlaying, playbackRate, onTransportStateChange]);

  // 60 FPS RequestAnimationFrame loop drawing bottom-anchored stems + Laranja Solar Neon (#ff5500) base
  useEffect(() => {
    let rafId = 0;

    const renderFrame = () => {
      const canvas = canvasRef.current;
      const audio = audioRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const targetW = Math.floor(canvasWidth * dpr);
          const targetH = Math.floor(CANVAS_HEIGHT * dpr);
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }

          const effectiveDur =
            (audio && Number.isFinite(audio.duration) && audio.duration > 0
              ? audio.duration
              : activeProfile?.durationSeconds) || 0;
          const currentSec = audio ? audio.currentTime : 0;

          if (audio && !audio.paused) {
            syncPlaybackState(currentSec, effectiveDur);
          }

          const progressRatio =
            effectiveDur > 0 ? Math.max(0, Math.min(1, currentSec / effectiveDur)) : 0;

          ctx.save();
          ctx.scale(dpr, dpr);

          // 1. Background tactical obsidian surface
          ctx.fillStyle = '#08090c';
          ctx.fillRect(0, 0, canvasWidth, CANVAS_HEIGHT);

          const bottomY = CANVAS_HEIGHT - BOTTOM_PAD;
          const plotH = Math.max(24, bottomY - TOP_BAND_PAD);

          // 2. Structural section regions
          if (structureData && structureData.length > 0 && effectiveDur > 0) {
            ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.textAlign = 'left';
            for (let i = 0; i < structureData.length; i++) {
              const sec = structureData[i];
              const x0 = (sec.start_time_seconds / effectiveDur) * canvasWidth;
              const x1 = (sec.end_time_seconds / effectiveDur) * canvasWidth;
              const sw = Math.max(0, x1 - x0);

              ctx.fillStyle =
                i % 2 === 0 ? 'rgba(201, 129, 58, 0.08)' : 'rgba(255, 255, 255, 0.02)';
              ctx.fillRect(x0, 0, sw, CANVAS_HEIGHT);

              ctx.strokeStyle = 'rgba(201, 129, 58, 0.25)';
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(Math.round(x0) + 0.5, 0);
              ctx.lineTo(Math.round(x0) + 0.5, CANVAS_HEIGHT);
              ctx.stroke();

              if (sw >= 42) {
                ctx.fillStyle = '#a3a3a3';
                ctx.fillText(sec.section.slice(0, 12), x0 + 4, 12);
              }
            }
          }

          // 3. Bottom baseline hairline
          ctx.fillStyle = '#1d2128';
          ctx.fillRect(0, bottomY, canvasWidth, 1);

          // 4. Vertical stems growing upward from bottom baseline with Laranja Solar Neon (#ff5500) base
          const { colCount, colRaw, colSub } = mappedColumns;
          const playedColFloat = progressRatio * (colCount - 1);

          for (let c = 0; c < colCount; c++) {
            const x = c * BAR_STRIDE;
            const rawVal = colRaw[c];
            const subVal = colSub[c];

            const totalH = Math.max(2, Math.round(rawVal * plotH));
            const neonH =
              subVal > 0
                ? Math.min(totalH, Math.max(2, Math.round(subVal * plotH * 0.8)))
                : 0;
            const upperH = totalH - neonH;
            const isPlayed = c <= playedColFloat;

            // Upper portion of the stem in standard tactical gray / amber
            if (upperH > 0) {
              ctx.fillStyle = isPlayed ? STEM_PLAYED : STEM_UNPLAYED;
              ctx.fillRect(x, bottomY - totalH, BAR_WIDTH, upperH);
            }

            // Bottom portion of the stem in Laranja Solar Neon (#ff5500) proportional to 17 Hz IIR sub-bass
            if (neonH > 0) {
              ctx.fillStyle = isPlayed ? NEON_SOLAR_PLAYED : NEON_SOLAR_UNPLAYED;
              ctx.fillRect(x, bottomY - neonH, BAR_WIDTH, neonH);
            }
          }

          // 5. 1.1.1 KICK first downbeat marker
          if (
            typeof firstDownbeatSeconds === 'number' &&
            firstDownbeatSeconds >= 0 &&
            effectiveDur > 0
          ) {
            const kickX = Math.round((firstDownbeatSeconds / effectiveDur) * canvasWidth) + 0.5;
            ctx.strokeStyle = '#ff5500';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([3, 2]);
            ctx.beginPath();
            ctx.moveTo(kickX, 0);
            ctx.lineTo(kickX, CANVAS_HEIGHT);
            ctx.stroke();
            ctx.setLineDash([]);

            const tag = '1.1.1 KICK';
            ctx.font = 'bold 9px ui-monospace, SFMono-Regular, Menlo, monospace';
            const tagW = ctx.measureText(tag).width + 6;
            const tagX = Math.min(canvasWidth - tagW - 2, Math.max(2, kickX + 3));
            ctx.fillStyle = 'rgba(10, 10, 10, 0.92)';
            ctx.fillRect(tagX, 2, tagW, 13);
            ctx.strokeStyle = 'rgba(255, 85, 0, 0.8)';
            ctx.lineWidth = 1;
            ctx.strokeRect(tagX, 2, tagW, 13);
            ctx.fillStyle = '#ff7733';
            ctx.textAlign = 'left';
            ctx.fillText(tag, tagX + 3, 11.5);
          }

          // 6. Hover scrubbing preview hairline
          if (hoverRatioRef.current !== null) {
            const hx = Math.round(hoverRatioRef.current * canvasWidth) + 0.5;
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(hx, 0);
            ctx.lineTo(hx, CANVAS_HEIGHT);
            ctx.stroke();
          }

          // 7. Active playhead cursor
          const playX = Math.round(progressRatio * canvasWidth) + 0.5;
          ctx.strokeStyle = '#f3f4f6';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(playX, 0);
          ctx.lineTo(playX, CANVAS_HEIGHT);
          ctx.stroke();

          ctx.restore();
        }
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    canvasWidth,
    mappedColumns,
    activeProfile,
    structureData,
    firstDownbeatSeconds,
    syncPlaybackState,
  ]);

  const seekByClientX = (clientX: number, rect: DOMRect) => {
    const audio = audioRef.current;
    if (!audio) return;
    const dur = audio.duration || activeProfile?.durationSeconds || 0;
    if (dur <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const nextTime = ratio * dur;
    audio.currentTime = nextTime;
    syncPlaybackState(nextTime, dur, !audio.paused, true);
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!isReady) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    isScrubbingRef.current = true;
    seekByClientX(e.clientX, e.currentTarget.getBoundingClientRect());
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    hoverRatioRef.current = ratio;
    if (isScrubbingRef.current) {
      seekByClientX(e.clientX, rect);
    }
  };

  const handlePointerUp = (e: PointerEvent<HTMLCanvasElement>) => {
    if (isScrubbingRef.current) {
      isScrubbingRef.current = false;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const handlePointerLeave = () => {
    if (!isScrubbingRef.current) {
      hoverRatioRef.current = null;
    }
  };

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio || !isReady) return;
    if (audio.paused) {
      void audio.play();
    } else {
      audio.pause();
    }
  };

  const jumpToSection = (startSec: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const dur = audio.duration || activeProfile?.durationSeconds || 0;
    if (dur <= 0) return;
    const clamped = Math.max(0, Math.min(dur, startSec));
    audio.currentTime = clamped;
    syncPlaybackState(clamped, dur, true, true);
    void audio.play().catch(() => {
      // Ignore autoplay interruption
    });
  };

  const displayDuration = durationSec || activeProfile?.durationSeconds || 0;

  return (
    <div className="tactical-border w-full p-4 bg-[#0a0a0a]">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#1a1a1a] pb-2.5 mb-3.5">
        <div>
          <h2 className="font-display text-lg tracking-widest text-[#cfcfcf] uppercase m-0">
            Waveform Interativa · Base Sub-Grave IIR
          </h2>
          <p className="font-mono text-[10px] text-[#8b939e] mt-0.5 tabular-nums">
            Filtro IIR 1-Polo {activeProfile?.cutoffHz ?? 17} Hz
            {activeProfile ? ` (α=${activeProfile.alpha.toFixed(5)})` : ''}
            <span className="mx-1.5" aria-hidden="true">·</span>
            Sub no Playhead: <span className="text-[#ff5500] font-bold">{liveSubPercent}%</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 font-mono text-[10px] text-[#9a9a9a] tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-2.5 h-2.5 inline-block shrink-0"
              style={{ backgroundColor: NEON_SOLAR_PLAYED }}
              aria-hidden="true"
            />
            Sub-Grave 17 Hz
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-2.5 h-2.5 inline-block shrink-0"
              style={{ backgroundColor: STEM_PLAYED }}
              aria-hidden="true"
            />
            Sinal Geral
          </span>
          <span className="text-[#e5e7eb] font-semibold">
            {formatClock(currentTimeUi)} / {formatClock(displayDuration)}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-3.5">
        <button
          type="button"
          onClick={togglePlay}
          disabled={!isReady}
          aria-label={isPlaying ? 'Pausar áudio' : 'Reproduzir áudio'}
          className="tactical-border shrink-0 w-12 h-12 min-w-[48px] min-h-[48px] flex items-center justify-center bg-[#161616] hover:bg-[#c9813a] hover:text-black text-[#c9813a] disabled:opacity-50 disabled:cursor-not-allowed transition-all active:scale-95 cursor-pointer"
        >
          {isPlaying ? (
            <Pause className="w-5 h-5 fill-current" />
          ) : (
            <Play className="w-5 h-5 ml-0.5 fill-current" />
          )}
        </button>

        <div ref={stageRef} className="flex-1 w-full overflow-hidden border border-[#1d2128]">
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onPointerLeave={handlePointerLeave}
            style={{ width: '100%', height: `${CANVAS_HEIGHT}px` }}
            className="block cursor-ew-resize touch-none select-none"
          />
        </div>
      </div>

      {/* Time-Stretching Speed Microscope (0.5x – 1.5x) with Native Pitch-Lock (preservesPitch) */}
      <div className="mt-3.5 bg-[#0e1117] border border-[#1d222c] p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPitchLock((prev) => !prev)}
            className={`min-h-[44px] sm:min-h-[34px] px-3 py-1 font-mono text-[11px] border inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all active:scale-95 cursor-pointer ${
              pitchLock
                ? 'border-emerald-500/70 bg-emerald-500/10 text-emerald-300 font-bold'
                : 'border-[#333c4d] bg-[#141821] text-[#94a3b8] hover:text-white'
            }`}
          >
            {pitchLock ? (
              <Lock className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Unlock className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{pitchLock ? 'Pitch-Lock Ativo' : 'Pitch Destravado'}</span>
          </button>

          <div className="inline-flex flex-wrap items-center gap-1">
            {SPEED_PRESETS.map((preset) => {
              const isSelected = Math.abs(playbackRate - preset) < 0.01;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setPlaybackRate(preset)}
                  className={`min-h-[44px] sm:min-h-[34px] px-2.5 py-1 font-mono text-[11px] border tabular-nums whitespace-nowrap shrink-0 transition-all active:scale-95 cursor-pointer ${
                    isSelected
                      ? 'border-[#c9813a] bg-[#c9813a] text-black font-bold'
                      : 'border-[#252c38] bg-[#090b10] text-[#cbd5e1] hover:border-[#475569] hover:text-white'
                  }`}
                >
                  {preset.toFixed(preset === 0.75 || preset === 1.25 ? 2 : 1)}x
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-1 items-center gap-3 min-w-[200px] lg:max-w-sm">
          <label
            htmlFor="pitch-lock-speed-slider"
            className="font-mono text-[10px] text-[#8b939e] uppercase whitespace-nowrap shrink-0"
          >
            Velocidade:
          </label>
          <input
            id="pitch-lock-speed-slider"
            type="range"
            min="0.5"
            max="1.5"
            step="0.05"
            value={playbackRate}
            onChange={(e) => setPlaybackRate(Number.parseFloat(e.target.value))}
            className="w-full accent-[#c9813a] cursor-pointer h-2 bg-[#1f242d]"
          />
          <span className="font-mono text-xs font-bold text-[#e5e7eb] tabular-nums whitespace-nowrap shrink-0">
            {playbackRate.toFixed(2)}x
            {typeof dspBpm === 'number' && dspBpm > 0
              ? ` · ${(dspBpm * playbackRate).toFixed(1)} BPM`
              : ''}
          </span>
        </div>
      </div>

      {structureData && structureData.length > 0 && (
        <div className="mt-4 border-t border-[#1a1a1a] pt-3.5">
          <h3 className="font-mono text-xs text-[#c9813a] mb-2">
            MARCADORES TÁTICOS (ESTRUTURA):
          </h3>
          <div className="flex flex-wrap gap-2">
            {structureData.map((sec, idx) => (
              <button
                key={`${sec.section}-${sec.start_time_seconds}-${idx}`}
                type="button"
                onClick={() => jumpToSection(sec.start_time_seconds)}
                className="min-h-[44px] sm:min-h-[36px] tactical-border px-3 py-1.5 text-[10px] font-mono text-[#cfcfcf] transition-all active:scale-95 hover:border-[#c9813a] hover:bg-[#c9813a]/10 hover:text-[#c9813a] cursor-pointer tabular-nums whitespace-nowrap"
              >
                {sec.section}{' '}
                <span className="text-[#c9813a] opacity-75">[{sec.start_time_seconds}s]</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
