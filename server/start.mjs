import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachRoomServer, getRoomStats } from './rooms.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', 'dist');
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';

if (!existsSync(path.join(root, 'index.html'))) {
  console.error('A pasta dist/ não existe. Rode "npm run build" antes de "npm start".');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function safeFilePath(pathname) {
  const relative = decodeURIComponent(pathname).replace(/^\/+/, '');
  const full = path.resolve(root, relative);
  if (full !== root && !full.startsWith(root + path.sep)) return null;
  return full;
}

const server = createServer((request, response) => {
  let url;
  try {
    url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
  } catch {
    response.writeHead(400).end('bad request');
    return;
  }

  if (url.pathname === '/health') {
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ ok: true, ...getRoomStats() }));
    return;
  }

  let filePath = safeFilePath(url.pathname);
  if (!filePath) {
    response.writeHead(403).end('forbidden');
    return;
  }

  if (url.pathname.endsWith('/')) filePath = path.join(filePath, 'index.html');

  if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
    const hasExtension = path.extname(url.pathname) !== '';
    if (hasExtension) {
      response.writeHead(404).end('not found');
      return;
    }
    filePath = path.join(root, 'index.html');
  }

  const extension = path.extname(filePath).toLowerCase();
  const headers = {
    'content-type': MIME[extension] ?? 'application/octet-stream',
    'cache-control': filePath.includes(`${path.sep}assets${path.sep}`)
      ? 'public, max-age=31536000, immutable'
      : 'no-cache',
  };

  response.writeHead(200, headers);
  createReadStream(filePath)
    .on('error', () => response.destroy())
    .pipe(response);
});

attachRoomServer(server);

server.listen(port, host, () => {
  console.log(`\ncaixa no ar em http://localhost:${port}`);
  const interfaces = networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        console.log(`  na rede local: http://${entry.address}:${port}`);
      }
    }
  }
  console.log('salas WebSocket em /ws\n');
});

function shutdown() {
  console.log('\nencerrando caixa…');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
