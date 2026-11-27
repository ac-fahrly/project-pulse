/**
 * Betrieb (11.4): Der API-Server liefert die gebaute Oberfläche (apps/web/dist) mit aus – ein Prozess, ein Port.
 * Dateien aus dist direkt, alle übrigen Seitenadressen bekommen index.html (Routing im Browser).
 * Ohne zusätzliche Abhängigkeit; Pfade außerhalb von dist werden abgewiesen.
 */
import type { FastifyInstance } from 'fastify';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

export function serveWeb(app: FastifyInstance, dir: string): void {
  const root = resolve(dir);
  const indexFile = resolve(root, 'index.html');
  if (!existsSync(indexFile)) throw new Error(`WEB_DIST: ${indexFile} fehlt – vorher „pnpm build“ ausführen.`);
  const index = readFileSync(indexFile);

  app.setNotFoundHandler(async (req, reply) => {
    const pathname = req.url.split('?')[0] ?? '/';
    if ((req.method !== 'GET' && req.method !== 'HEAD') || pathname.startsWith('/api/')) {
      return reply.status(404).send({ error: 'not_found', message: 'Nicht gefunden.' });
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return reply.status(400).send({ error: 'bad_request', message: 'Ungültige Adresse.' });
    }
    const file = resolve(root, `.${decoded}`);
    if (file.startsWith(root + sep) && existsSync(file) && statSync(file).isFile()) {
      const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
      // Gebaute Dateien tragen einen Hash im Namen und ändern sich nie
      reply.header('cache-control', decoded.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      return reply.type(type).send(await readFile(file));
    }
    if (extname(decoded)) return reply.status(404).type('text/plain; charset=utf-8').send('Nicht gefunden.');
    return reply.header('cache-control', 'no-cache').type('text/html; charset=utf-8').send(index);
  });
}
