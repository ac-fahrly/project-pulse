/**
 * Baut die Demo-Version als eine einzige HTML-Datei (ohne Server, per Doppelklick zu öffnen):
 * Vite-Build mit vite.demo.config.ts, danach JS, CSS (inkl. Schriften), Favicon und den Daten-Snapshot
 * (apps/web/.demo/snapshot.json, erzeugt von apps/api/scripts/demo-snapshot.ts) in die HTML-Datei einbetten.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outFile = resolve(web, '../../demo/ProjectPulse-Demo.html');
const snapshot = JSON.parse(readFileSync(join(web, '.demo/snapshot.json'), 'utf8'));

await build({ root: web, configFile: join(web, 'vite.demo.config.ts'), logLevel: 'warn' });
const dist = join(web, 'dist-demo');
let html = readFileSync(join(dist, 'index.html'), 'utf8');

const asset = (ref) => readFileSync(join(dist, ref.replace(/^\.?\//, '')), 'utf8');
// Skript-Inhalte dürfen kein „</script“ enthalten
const safeScript = (code) => code.replace(/<\/script/gi, '<\\/script');
const json = JSON.stringify(snapshot).replace(/</g, '\\u003c');

html = html.replace(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g, (_m, href) => `<style>\n${asset(href)}\n</style>`);
html = html.replace(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/g, (_m, src) =>
  `<script>window.__PULSE_DEMO__ = ${json};</script>\n<script type="module">\n${safeScript(asset(src))}\n</script>`,
);
html = html.replace(/<link rel="icon"[^>]*href="([^"]+)"[^>]*>/, (_m, href) =>
  `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,${Buffer.from(asset(href)).toString('base64')}" />`,
);
html = html.replace('<title>ProjectPulse</title>', '<title>ProjectPulse – Demo</title>');
if (/src="\.?\/assets|href="\.?\/assets/.test(html)) throw new Error('Nicht alle Assets eingebettet.');

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, html);
console.log(`Demo-Datei: ${outFile} (${(Buffer.byteLength(html) / 1024 / 1024).toFixed(1)} MB, ${Object.keys(snapshot.responses).length} Ansichten, Stand ${snapshot.generatedAt.slice(0, 10)})`);
