import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import videoRoutes from './routes/videoRoutes.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { getDownloaderStatus, initYtdlp } from './services/ytdlpService.js';
import { shutdownStylize } from './services/stylizeService.js';

const app = express();
const DEFAULT_PORT = 5050;
// IIS/iisnode supplies a Windows named pipe instead of a numeric TCP port.
const portValue = process.env.PORT || `${DEFAULT_PORT}`;
const PORT = portValue.startsWith('\\\\.\\pipe\\') ? portValue : Number.parseInt(portValue, 10);
const HOST = process.env.HOST || '0.0.0.0';
const __dirname = dirname(fileURLToPath(import.meta.url));
const clientDist = process.env.CLIENT_DIST || join(__dirname, '..', '..', 'public');

// ----- Security & infra middleware -----
app.use(helmet({
  // We stream binary downloads, so disable CSP defaults that could interfere.
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  strictTransportSecurity: process.env.HTTP_ONLY !== 'true',
}));
app.use(compression());
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

const defaultAllowedOrigins = [
  'http://localhost:5173',
  'https://shailsoft.github.io',
  'https://shailsoft-videodownloader.onrender.com',
];

const allowedOrigins = (process.env.CORS_ORIGIN || defaultAllowedOrigins.join(','))
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

function isAllowedOrigin(origin) {
  if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
    return true;
  }

  // Vite tries the next available port when 5173 is busy. Allow any loopback
  // port during local development so the API continues to work on 5174, 5175,
  // etc. Production remains restricted to CORS_ORIGIN above.
  if (process.env.NODE_ENV !== 'production') {
    try {
      const { protocol, hostname } = new URL(origin);
      const isHttp = protocol === 'http:' || protocol === 'https:';
      const isLoopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
      return isHttp && isLoopback;
    } catch {
      return false;
    }
  }

  return false;
}

app.use(cors({
  origin(origin, callback) {
    if (isAllowedOrigin(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error(`CORS blocked origin: ${origin}`));
  },
  credentials: false,
}));

app.use(express.json({ limit: '64kb' }));

// ----- Rate limiting (avoid abuse on a public endpoint) -----
app.use('/api/', rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  // <video> elements issue many Range requests during playback — exempt
  // streaming endpoints so they don't trip the limiter.
  skip: (req) => req.method === 'GET' && /^\/video\/stylize\/[^/]+(?:\/(preview|download))?$/.test(req.path),
}));

// ----- Routes -----
app.get(['/api/health', '/api/vdownload'], (_req, res) => res.json({
  ok: true,
  uptime: process.uptime(),
  downloader: getDownloaderStatus(),
}));
app.use('/api/video', videoRoutes);

// The production image contains the compiled React application. Serving it
// from this process keeps browser requests and the API on the same origin.
if (existsSync(join(clientDist, 'index.html'))) {
  app.use(express.static(clientDist, { index: false, maxAge: '1h' }));
  app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
    res.sendFile(join(clientDist, 'index.html'));
  });
}

// ----- Error handlers (must be last) -----
app.use(notFoundHandler);
app.use(errorHandler);

// Bootstrap yt-dlp (and detect ffmpeg) BEFORE accepting requests.
initYtdlp()
  .then(() => {
    const listenOptions = typeof PORT === 'string' ? { path: PORT } : { port: PORT, host: HOST };
    const server = app.listen(listenOptions, () => {
      // eslint-disable-next-line no-console
      console.log(`▶ VidGrab API listening on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
    });
    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        console.error(`[server] Port ${PORT} is already in use.`);
        console.error('[server] Stop the other process or set a different PORT in server/.env.');
        process.exit(1);
      }
      throw err;
    });
    // Stylize jobs (ffmpeg pass over the whole video) can take minutes for
    // longer inputs — extend keep-alive / headers / request timeouts.
    server.requestTimeout = 0;          // no overall request timeout
    server.headersTimeout = 10 * 60_000;
    server.keepAliveTimeout = 10 * 60_000;
    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.once(signal, async () => {
        server.close();
        await shutdownStylize();
        server.closeAllConnections();
        process.exit(0);
      });
    }
  })
  .catch((err) => {
    console.error('[bootstrap] fatal:', err);
    process.exitCode = 1;
  });
