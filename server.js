import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const BLOCKED_FILES = new Set([
  '/server.js',
  '/package.json',
  '/package-lock.json',
  '/metadata.json',
  '/.env',
  '/.env.example',
]);

app.use((req, res, next) => {
  let cleanPath;
  try {
    cleanPath = decodeURIComponent(req.path || '/');
  } catch {
    return res.status(400).end();
  }
  if (
    BLOCKED_FILES.has(cleanPath) ||
    cleanPath.startsWith('/node_modules') ||
    cleanPath.split('/').some((seg) => seg.startsWith('.') && seg.length > 1)
  ) {
    return res.status(404).end();
  }
  next();
});

// Guard against stale browser Range requests (e.g. after video files are re-encoded smaller)
app.use(async (req, res, next) => {
  const range = req.headers.range;
  if (!range || (req.method !== 'GET' && req.method !== 'HEAD')) {
    return next();
  }
  let cleanPath;
  try {
    cleanPath = decodeURIComponent(req.path || '/');
  } catch {
    return res.status(400).end();
  }
  if (!/\.(mp4|webm|mov|m4v)$/i.test(cleanPath)) {
    return next();
  }
  const rel = cleanPath.replace(/^\/+/, '');
  const roots = [path.join(__dirname, 'public'), __dirname];
  for (const root of roots) {
    const candidate = path.resolve(root, rel);
    if (!candidate.startsWith(root + path.sep)) continue;
    try {
      const stat = await fs.stat(candidate);
      if (!stat.isFile()) continue;
      const m = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
      if (!m) {
        delete req.headers.range;
        return next();
      }
      const start = m[1] === '' ? null : Number(m[1]);
      const end = m[2] === '' ? null : Number(m[2]);
      if (
        (start !== null && (!Number.isFinite(start) || start >= stat.size)) ||
        (start !== null && end !== null && end < start) ||
        (start === null && (end === null || end <= 0))
      ) {
        res.setHeader('Content-Range', `bytes */${stat.size}`);
        return res.status(416).end();
      }
      return next();
    } catch {
      // Try next static root
    }
  }
  return next();
});

app.use(
  express.static(path.join(__dirname, 'public'), {
    setHeaders(res, filePath) {
      if (/\.(mp4|webm|mov|m4v)$/i.test(filePath)) {
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'public, max-age=3600');
      }
    },
  }),
);

app.use(
  express.static(__dirname, {
    index: 'index.html',
    setHeaders(res, filePath) {
      if (filePath.endsWith('.webmanifest')) {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      } else if (filePath.endsWith('sw.js')) {
        res.setHeader('Cache-Control', 'no-cache');
      } else if (/\.(mp4|webm|mov|m4v)$/i.test(filePath)) {
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'public, max-age=3600');
      }
    },
  }),
);

app.use((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(404).end();
  }
  if (path.extname(req.path)) {
    return res.status(404).end();
  }
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.use((err, req, res, _next) => {
  if (res.headersSent) return;
  const status = Number(err && (err.status || err.statusCode)) || 500;
  if (status === 416 || (err && err.name === 'RangeNotSatisfiableError')) {
    return res.status(416).end();
  }
  if (status >= 400 && status < 500) {
    return res.status(status).end();
  }
  console.error('Server error:', err && err.message ? err.message : err);
  res.status(500).end();
});

app.listen(PORT, HOST, () => {
  console.log(`Luka Coffee server listening on http://${HOST}:${PORT}`);
});
