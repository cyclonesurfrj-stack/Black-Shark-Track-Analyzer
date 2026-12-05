import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  LiveMusicGenerationConfig,
  LiveMusicServerMessage,
  LiveMusicSession,
  WeightedPrompt,
} from '@google/genai';
import { getRealtimeAudioSynthClient } from './geminiClient';

export type TopEndPresetId = 'hats' | 'rides' | 'stabs' | 'textures';

interface ClientStartOrUpdateMessage {
  type: 'start' | 'update_params';
  bpm?: number;
  density?: number;
  brightness?: number;
  presets?: TopEndPresetId[];
  resetBpmContext?: boolean;
}

interface ClientControlMessage {
  type: 'pause' | 'resume' | 'reset_context' | 'stop';
}

type IncomingAuditClientMessage = ClientStartOrUpdateMessage | ClientControlMessage;

const REALTIME_SYNTH_MODEL = 'models/lyria-realtime-exp';
const AUDIT_WS_PATH = '/api/top-end-audit/ws';

const PRESET_PROMPT_MAP: Record<TopEndPresetId, string> = {
  hats: 'Crisp electronic 909 closed and open hi-hats, tight shuffling shaker percussion, ultra-clean high-frequency transients, no bass, no low kick',
  rides:
    'Driving club ride cymbal groove, metallic shimmering offbeat cymbals, airy high-end rhythm, zero bass, no sub frequencies',
  stabs:
    'Short percussive techno mid-high chord stabs, rhythmic hypnotic upper-mid synth hits, high-passed, no bassline, no sub',
  textures:
    'Airy granular high-frequency percussion textures, subtle crisp top-end rhythmic noise and club atmosphere, zero bass',
};

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, value));
}

export function normalizeAuditBpm(rawBpm: unknown): number {
  if (typeof rawBpm !== 'number' || !Number.isFinite(rawBpm) || rawBpm <= 0) {
    return 128;
  }
  let adjusted = rawBpm;
  while (adjusted < 60) {
    adjusted *= 2;
  }
  while (adjusted > 200) {
    adjusted /= 2;
  }
  return Math.max(60, Math.min(200, Math.round(adjusted)));
}

function buildWeightedPrompts(presets: unknown): WeightedPrompt[] {
  const validIds: TopEndPresetId[] = Array.isArray(presets)
    ? presets.filter(
        (item): item is TopEndPresetId =>
          item === 'hats' || item === 'rides' || item === 'stabs' || item === 'textures',
      )
    : [];

  const chosen: TopEndPresetId[] = validIds.length > 0 ? validIds : ['hats', 'rides'];
  const equalWeight = Number((1 / chosen.length).toFixed(3));

  return chosen.map((id) => ({
    text: PRESET_PROMPT_MAP[id],
    weight: Math.max(0.1, equalWeight),
  }));
}

function buildGenerationConfig(msg: ClientStartOrUpdateMessage): LiveMusicGenerationConfig {
  return {
    bpm: normalizeAuditBpm(msg.bpm),
    density: clampNumber(msg.density, 0, 1, 0.55),
    brightness: clampNumber(msg.brightness, 0, 1, 0.7),
    guidance: 4.2,
    muteBass: true,
    muteDrums: false,
  };
}

function sendJsonSafe(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function formatUpstreamError(rawErr: unknown): string {
  const text = rawErr instanceof Error ? rawErr.message : String(rawErr ?? '');
  if (text.includes('GEMINI_API_KEY') || text.includes('API_KEY_INVALID') || text.includes('403')) {
    return 'Chave de servidor ausente ou sem permissão para síntese em tempo real. Verifique Settings > Secrets.';
  }
  if (text.includes('429') || text.includes('RESOURCE_EXHAUSTED')) {
    return 'Limite de requisições atingido no motor em tempo real (429). Aguarde alguns segundos e tente novamente.';
  }
  return text || 'Falha na conexão com o motor de síntese de Top-End em tempo real.';
}

export function attachTopEndAuditWebSocketBridge(httpServer: HttpServer): void {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    let pathname: string;
    try {
      const parsedUrl = new URL(request.url ?? '/', 'http://localhost');
      pathname = parsedUrl.pathname;
    } catch {
      return;
    }

    if (pathname !== AUDIT_WS_PATH) {
      return;
    }

    wss.handleUpgrade(request, socket, head, (clientWs) => {
      wss.emit('connection', clientWs, request);
    });
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let session: LiveMusicSession | null = null;
    let connectPromise: Promise<LiveMusicSession> | null = null;
    let isClosed = false;
    let resolveSetupReady: (() => void) | null = null;

    const cleanupSession = () => {
      const current = session;
      session = null;
      connectPromise = null;
      resolveSetupReady = null;
      if (current) {
        try {
          current.close();
        } catch {
          // Ignore close errors during teardown
        }
      }
    };

    const ensureSession = async (): Promise<LiveMusicSession> => {
      if (session) {
        return session;
      }
      if (connectPromise) {
        return connectPromise;
      }

      connectPromise = (async () => {
        const client = getRealtimeAudioSynthClient();
        const setupReadyPromise = new Promise<void>((resolve) => {
          resolveSetupReady = resolve;
          setTimeout(() => resolve(), 750);
        });

        const createdSession = await client.live.music.connect({
          model: REALTIME_SYNTH_MODEL,
          callbacks: {
            onmessage: (message: LiveMusicServerMessage) => {
              if (isClosed) return;

              if (message.setupComplete && resolveSetupReady) {
                resolveSetupReady();
                resolveSetupReady = null;
              }

              if (message.filteredPrompt?.filteredReason) {
                sendJsonSafe(clientWs, {
                  type: 'warning',
                  message: `Filtro de textura aplicado: ${message.filteredPrompt.filteredReason}`,
                });
              }

              const chunks = message.serverContent?.audioChunks;
              if (chunks && chunks.length > 0) {
                for (const chunk of chunks) {
                  if (chunk.data) {
                    sendJsonSafe(clientWs, {
                      type: 'audio',
                      data: chunk.data,
                      mimeType: chunk.mimeType ?? 'audio/pcm;rate=48000',
                    });
                  }
                }
              }
            },
            onerror: (errEvent: unknown) => {
              if (isClosed) return;
              const errObj =
                typeof errEvent === 'object' && errEvent !== null && 'error' in errEvent
                  ? (errEvent as { error?: unknown }).error
                  : errEvent;
              sendJsonSafe(clientWs, {
                type: 'error',
                message: formatUpstreamError(errObj),
              });
            },
            onclose: () => {
              session = null;
              connectPromise = null;
              if (!isClosed) {
                sendJsonSafe(clientWs, {
                  type: 'status',
                  status: 'idle',
                });
              }
            },
          },
        });

        await setupReadyPromise;
        session = createdSession;
        return createdSession;
      })();

      try {
        return await connectPromise;
      } catch (err) {
        connectPromise = null;
        throw err;
      }
    };

    clientWs.on('message', async (rawData) => {
      if (isClosed) return;

      let msg: IncomingAuditClientMessage;
      try {
        msg = JSON.parse(rawData.toString()) as IncomingAuditClientMessage;
      } catch {
        sendJsonSafe(clientWs, {
          type: 'error',
          message: 'Comando inválido enviado ao Deck 3.',
        });
        return;
      }

      try {
        if (msg.type === 'start') {
          sendJsonSafe(clientWs, { type: 'status', status: 'connecting' });
          const activeSession = await ensureSession();
          const weightedPrompts = buildWeightedPrompts(msg.presets);
          const generationConfig = buildGenerationConfig(msg);

          await activeSession.setWeightedPrompts({ weightedPrompts });
          await activeSession.setMusicGenerationConfig({
            musicGenerationConfig: generationConfig,
          });
          activeSession.play();

          sendJsonSafe(clientWs, {
            type: 'status',
            status: 'streaming',
            appliedBpm: generationConfig.bpm,
            muteBass: true,
          });
          return;
        }

        if (msg.type === 'update_params') {
          if (!session) return;
          const weightedPrompts = buildWeightedPrompts(msg.presets);
          const generationConfig = buildGenerationConfig(msg);

          await session.setWeightedPrompts({ weightedPrompts });
          await session.setMusicGenerationConfig({
            musicGenerationConfig: generationConfig,
          });

          if (msg.resetBpmContext) {
            session.resetContext();
          }

          sendJsonSafe(clientWs, {
            type: 'params_ack',
            appliedBpm: generationConfig.bpm,
            muteBass: true,
          });
          return;
        }

        if (msg.type === 'pause') {
          if (session) {
            session.pause();
            sendJsonSafe(clientWs, { type: 'status', status: 'paused' });
          }
          return;
        }

        if (msg.type === 'resume') {
          if (session) {
            session.play();
            sendJsonSafe(clientWs, { type: 'status', status: 'streaming' });
          }
          return;
        }

        if (msg.type === 'reset_context') {
          if (session) {
            session.resetContext();
          }
          return;
        }

        if (msg.type === 'stop') {
          if (session) {
            try {
              session.stop();
            } catch {
              // Ignore stop errors before close
            }
          }
          cleanupSession();
          sendJsonSafe(clientWs, { type: 'status', status: 'idle' });
        }
      } catch (err) {
        cleanupSession();
        sendJsonSafe(clientWs, {
          type: 'error',
          message: formatUpstreamError(err),
        });
      }
    });

    clientWs.on('close', () => {
      isClosed = true;
      cleanupSession();
    });

    clientWs.on('error', () => {
      isClosed = true;
      cleanupSession();
    });
  });
}
