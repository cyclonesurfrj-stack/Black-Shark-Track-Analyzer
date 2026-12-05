import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import os from 'node:os';
import path from 'node:path';
import { unlink } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createViteServer } from 'vite';
import { runMultiModelTrackAnalysis } from './server/analyzeTrackPipeline';
import { attachTopEndAuditWebSocketBridge } from './server/topEndAuditBridge';
import type { DspAnalysisResult } from './src/types/analysis';
import type { AudioMetadata } from './src/services/metadataParser';

const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD_BYTES = 60 * 1024 * 1024; // 60 MB

const ALLOWED_EXTENSIONS = new Set([
  '.mp3',
  '.wav',
  '.m4a',
  '.flac',
  '.ogg',
  '.aif',
  '.aiff',
  '.aac',
  '.webm',
]);

function resolveAudioMimeType(filename: string, providedMime?: string): string {
  if (providedMime && providedMime.startsWith('audio/')) {
    return providedMime;
  }
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.mp3':
      return 'audio/mpeg';
    case '.wav':
      return 'audio/wav';
    case '.m4a':
      return 'audio/mp4';
    case '.flac':
      return 'audio/flac';
    case '.ogg':
      return 'audio/ogg';
    case '.aif':
    case '.aiff':
      return 'audio/aiff';
    case '.aac':
      return 'audio/aac';
    case '.webm':
      return 'audio/webm';
    default:
      return 'audio/mpeg';
  }
}

const upload = multer({
  dest: os.tmpdir(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const isAudioMime = file.mimetype.startsWith('audio/');
    if (isAudioMime || ALLOWED_EXTENSIONS.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Formato inválido. Envie apenas arquivos de áudio (MP3, WAV, M4A, FLAC, OGG, AIFF).'));
    }
  },
});

function parseOptionalJson<T>(raw: unknown): T | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post('/api/analyze', (req: Request, res: Response) => {
    upload.single('audio')(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        const message =
          uploadErr instanceof Error ? uploadErr.message : 'Erro ao receber arquivo de áudio.';
        res.status(400).json({ error: message });
        return;
      }

      const uploadedFile = req.file;
      if (!uploadedFile) {
        res.status(400).json({ error: 'Nenhum arquivo de áudio enviado.' });
        return;
      }

      try {
        const dsp = parseOptionalJson<DspAnalysisResult>(req.body?.dsp);
        const metadata = parseOptionalJson<AudioMetadata>(req.body?.metadata);
        const mimeType = resolveAudioMimeType(uploadedFile.originalname, uploadedFile.mimetype);

        const bundle = await runMultiModelTrackAnalysis({
          filePath: uploadedFile.path,
          originalName: uploadedFile.originalname,
          mimeType,
          dsp,
          metadata,
        });

        res.json(bundle);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Falha interna durante a análise multi-modelo.';
        const statusCode =
          message.includes('GEMINI_API_KEY')
            ? 500
            : message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
              ? 429
              : message.includes('403') || message.includes('PERMISSION_DENIED')
                ? 403
                : 502;
        res.status(statusCode).json({ error: message });
      } finally {
        try {
          await unlink(uploadedFile.path);
        } catch {
          // Ignore temp cleanup failure
        }
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = createHttpServer(app);
  attachTopEndAuditWebSocketBridge(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Black Shark Analytical Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
