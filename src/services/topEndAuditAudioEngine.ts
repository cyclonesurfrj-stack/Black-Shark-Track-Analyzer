export type TopEndPresetId = 'hats' | 'rides' | 'stabs' | 'textures';

export type Deck3ConnectionStatus = 'idle' | 'connecting' | 'streaming' | 'paused' | 'error';

export interface Deck3AudioParams {
  bpm: number;
  density: number;
  brightness: number;
  presets: TopEndPresetId[];
}

export interface Deck3LevelSnapshot {
  peakLeft: number;
  peakRight: number;
  rmsDb: number;
}

export interface NormalizedBpmInfo {
  targetBpm: number;
  ratioLabel: '1x' | '2x' | '0.5x';
}

interface ServerSocketMessage {
  type: 'audio' | 'status' | 'params_ack' | 'warning' | 'error';
  data?: string;
  mimeType?: string;
  status?: Deck3ConnectionStatus;
  appliedBpm?: number;
  muteBass?: boolean;
  message?: string;
}

interface EngineCallbacks {
  onStatusChange: (status: Deck3ConnectionStatus, appliedBpm?: number) => void;
  onError: (message: string) => void;
  onWarning?: (message: string) => void;
}

const SAMPLE_RATE_HZ = 48000;
const CHANNELS = 2;
const INITIAL_JITTER_BUFFER_SEC = 0.08;

export function computeNormalizedDeckBpm(rawBpm: number | null | undefined): NormalizedBpmInfo {
  if (typeof rawBpm !== 'number' || !Number.isFinite(rawBpm) || rawBpm <= 0) {
    return { targetBpm: 128, ratioLabel: '1x' };
  }
  let adjusted = rawBpm;
  let ratioLabel: '1x' | '2x' | '0.5x' = '1x';

  if (adjusted < 60) {
    while (adjusted < 60) {
      adjusted *= 2;
    }
    ratioLabel = '2x';
  } else if (adjusted > 200) {
    while (adjusted > 200) {
      adjusted /= 2;
    }
    ratioLabel = '0.5x';
  }

  return {
    targetBpm: Math.max(60, Math.min(200, Math.round(adjusted))),
    ratioLabel,
  };
}

function decodeBase64StereoPcm16(
  ctx: AudioContext,
  base64Data: string,
): AudioBuffer | null {
  const binary = window.atob(base64Data);
  const byteLength = binary.length;
  const alignedLength = byteLength - (byteLength % 4);
  if (alignedLength <= 0) {
    return null;
  }

  const bytes = new Uint8Array(alignedLength);
  for (let i = 0; i < alignedLength; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  const view = new DataView(bytes.buffer);
  const frameCount = alignedLength / (CHANNELS * 2);
  if (frameCount <= 0) {
    return null;
  }

  const audioBuffer = ctx.createBuffer(CHANNELS, frameCount, SAMPLE_RATE_HZ);
  const left = audioBuffer.getChannelData(0);
  const right = audioBuffer.getChannelData(1);

  for (let frame = 0; frame < frameCount; frame++) {
    const byteOffset = frame * 4;
    const sampleL = view.getInt16(byteOffset, true);
    const sampleR = view.getInt16(byteOffset + 2, true);
    left[frame] = sampleL / 32768;
    right[frame] = sampleR / 32768;
  }

  return audioBuffer;
}

export class TopEndAuditAudioEngine {
  private ws: WebSocket | null = null;
  private audioCtx: AudioContext | null = null;
  private highPassNode: BiquadFilterNode | null = null;
  private gainNode: GainNode | null = null;
  private splitterNode: ChannelSplitterNode | null = null;
  private analyserLeft: AnalyserNode | null = null;
  private analyserRight: AnalyserNode | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private desiredGain = 0.8;
  private isBypassed = false;
  private safetyHighPassEnabled = true;
  private acceptIncomingAudio = false;
  private readonly callbacks: EngineCallbacks;
  private readonly meterBufLeft = new Float32Array(256);
  private readonly meterBufRight = new Float32Array(256);

  constructor(callbacks: EngineCallbacks) {
    this.callbacks = callbacks;
  }

  private ensureAudioGraph(): AudioContext {
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      const win = window as Window & { webkitAudioContext?: typeof AudioContext };
      const AudioCtxCtor = window.AudioContext || win.webkitAudioContext;
      const ctx = new AudioCtxCtor({ sampleRate: SAMPLE_RATE_HZ });

      const highPass = ctx.createBiquadFilter();
      highPass.type = 'highpass';
      highPass.frequency.value = this.safetyHighPassEnabled ? 160 : 10;
      highPass.Q.value = 0.707;

      const gain = ctx.createGain();
      gain.gain.value = this.isBypassed ? 0 : this.desiredGain;

      const splitter = ctx.createChannelSplitter(2);
      const anaL = ctx.createAnalyser();
      const anaR = ctx.createAnalyser();
      anaL.fftSize = 256;
      anaR.fftSize = 256;
      anaL.smoothingTimeConstant = 0.65;
      anaR.smoothingTimeConstant = 0.65;

      highPass.connect(gain);
      gain.connect(ctx.destination);
      gain.connect(splitter);
      splitter.connect(anaL, 0);
      splitter.connect(anaR, 1);

      this.audioCtx = ctx;
      this.highPassNode = highPass;
      this.gainNode = gain;
      this.splitterNode = splitter;
      this.analyserLeft = anaL;
      this.analyserRight = anaR;
      this.nextStartTime = 0;
    }

    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }

    return this.audioCtx;
  }

  private ensureWebSocket(): Promise<WebSocket> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve(this.ws);
    }

    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore stale socket close error
      }
      this.ws = null;
    }

    return new Promise<WebSocket>((resolve, reject) => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socketUrl = `${protocol}//${window.location.host}/api/top-end-audit/ws`;
      const socket = new WebSocket(socketUrl);
      let settled = false;

      socket.onopen = () => {
        settled = true;
        this.ws = socket;
        resolve(socket);
      };

      socket.onmessage = (event: MessageEvent<string>) => {
        this.handleServerMessage(event.data);
      };

      socket.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error('Não foi possível abrir o canal de áudio em tempo real do Deck 3.'));
        }
      };

      socket.onclose = () => {
        if (this.ws === socket) {
          this.ws = null;
          if (this.acceptIncomingAudio) {
            this.acceptIncomingAudio = false;
            this.flushScheduledAudio();
            this.callbacks.onStatusChange('idle');
          }
        }
        if (!settled) {
          settled = true;
          reject(new Error('Conexão encerrada antes de iniciar o stream do Deck 3.'));
        }
      };
    });
  }

  private handleServerMessage(rawJson: string): void {
    let msg: ServerSocketMessage;
    try {
      msg = JSON.parse(rawJson) as ServerSocketMessage;
    } catch {
      return;
    }

    if (msg.type === 'audio' && msg.data && this.acceptIncomingAudio) {
      this.enqueueAudioChunk(msg.data);
      return;
    }

    if (msg.type === 'status' && msg.status) {
      this.callbacks.onStatusChange(msg.status, msg.appliedBpm);
      return;
    }

    if (msg.type === 'params_ack') {
      if (typeof msg.appliedBpm === 'number') {
        this.callbacks.onStatusChange('streaming', msg.appliedBpm);
      }
      return;
    }

    if (msg.type === 'warning' && msg.message) {
      this.callbacks.onWarning?.(msg.message);
      return;
    }

    if (msg.type === 'error' && msg.message) {
      this.acceptIncomingAudio = false;
      this.flushScheduledAudio();
      this.callbacks.onStatusChange('error');
      this.callbacks.onError(msg.message);
    }
  }

  private enqueueAudioChunk(base64Data: string): void {
    const ctx = this.ensureAudioGraph();
    if (!this.highPassNode) return;

    const buffer = decodeBase64StereoPcm16(ctx, base64Data);
    if (!buffer) return;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.highPassNode);

    const now = ctx.currentTime;
    if (this.nextStartTime < now + 0.01) {
      this.nextStartTime = now + INITIAL_JITTER_BUFFER_SEC;
    }

    source.start(this.nextStartTime);
    this.nextStartTime += buffer.duration;
    this.activeSources.add(source);

    source.onended = () => {
      this.activeSources.delete(source);
    };
  }

  public flushScheduledAudio(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped buffer nodes
      }
    }
    this.activeSources.clear();
    if (this.audioCtx) {
      this.nextStartTime = this.audioCtx.currentTime;
    } else {
      this.nextStartTime = 0;
    }
  }

  public async start(params: Deck3AudioParams): Promise<void> {
    this.ensureAudioGraph();
    this.flushScheduledAudio();
    this.acceptIncomingAudio = true;
    this.callbacks.onStatusChange('connecting');

    try {
      const socket = await this.ensureWebSocket();
      socket.send(
        JSON.stringify({
          type: 'start',
          bpm: params.bpm,
          density: params.density,
          brightness: params.brightness,
          presets: params.presets,
        }),
      );
    } catch (err) {
      this.acceptIncomingAudio = false;
      this.callbacks.onStatusChange('error');
      this.callbacks.onError(
        err instanceof Error ? err.message : 'Falha ao iniciar o motor do Deck 3.',
      );
    }
  }

  public updateParams(params: Deck3AudioParams, resetBpmContext: boolean = false): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (resetBpmContext) {
      this.flushScheduledAudio();
    }
    this.ws.send(
      JSON.stringify({
        type: 'update_params',
        bpm: params.bpm,
        density: params.density,
        brightness: params.brightness,
        presets: params.presets,
        resetBpmContext,
      }),
    );
  }

  public pause(): void {
    this.acceptIncomingAudio = false;
    this.flushScheduledAudio();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'pause' }));
    }
    this.callbacks.onStatusChange('paused');
  }

  public resume(): void {
    this.ensureAudioGraph();
    this.flushScheduledAudio();
    this.acceptIncomingAudio = true;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'resume' }));
      this.callbacks.onStatusChange('streaming');
    }
  }

  public resetPattern(): void {
    this.flushScheduledAudio();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'reset_context' }));
    }
  }

  public stop(): void {
    this.acceptIncomingAudio = false;
    this.flushScheduledAudio();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'stop' }));
    }
    this.callbacks.onStatusChange('idle');
  }

  public setGain(gainValue: number): void {
    this.desiredGain = Math.max(0, Math.min(1.2, gainValue));
    if (this.gainNode && this.audioCtx) {
      const target = this.isBypassed ? 0 : this.desiredGain;
      this.gainNode.gain.setTargetAtTime(target, this.audioCtx.currentTime, 0.015);
    }
  }

  public setBypass(bypassed: boolean): void {
    this.isBypassed = bypassed;
    if (this.gainNode && this.audioCtx) {
      const target = bypassed ? 0 : this.desiredGain;
      this.gainNode.gain.setTargetAtTime(target, this.audioCtx.currentTime, 0.012);
    }
  }

  public setSafetyHighPass(enabled: boolean): void {
    this.safetyHighPassEnabled = enabled;
    if (this.highPassNode && this.audioCtx) {
      this.highPassNode.frequency.setTargetAtTime(
        enabled ? 160 : 10,
        this.audioCtx.currentTime,
        0.02,
      );
    }
  }

  public readLevels(): Deck3LevelSnapshot {
    if (!this.analyserLeft || !this.analyserRight || !this.acceptIncomingAudio) {
      return { peakLeft: 0, peakRight: 0, rmsDb: -60 };
    }

    this.analyserLeft.getFloatTimeDomainData(this.meterBufLeft);
    this.analyserRight.getFloatTimeDomainData(this.meterBufRight);

    let maxL = 0;
    let maxR = 0;
    let sumSq = 0;
    const len = this.meterBufLeft.length;

    for (let i = 0; i < len; i++) {
      const sL = Math.abs(this.meterBufLeft[i]);
      const sR = Math.abs(this.meterBufRight[i]);
      if (sL > maxL) maxL = sL;
      if (sR > maxR) maxR = sR;
      sumSq += sL * sL + sR * sR;
    }

    const rms = Math.sqrt(sumSq / (len * 2));
    const rmsDb = rms > 0.0001 ? Math.max(-60, Math.min(0, 20 * Math.log10(rms))) : -60;

    return {
      peakLeft: Math.min(1, maxL * 1.45),
      peakRight: Math.min(1, maxR * 1.45),
      rmsDb,
    };
  }

  public destroy(): void {
    this.acceptIncomingAudio = false;
    this.flushScheduledAudio();
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'stop' }));
        }
        this.ws.close();
      } catch {
        // Ignore teardown socket error
      }
      this.ws = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {
        // Ignore close error
      });
      this.audioCtx = null;
    }
    this.highPassNode?.disconnect();
    this.gainNode?.disconnect();
    this.splitterNode?.disconnect();
    this.highPassNode = null;
    this.gainNode = null;
    this.splitterNode = null;
    this.analyserLeft = null;
    this.analyserRight = null;
  }
}
