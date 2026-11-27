/**
 * Demo-Version als einzelne HTML-Datei: gleicher Code, API aus eingebettetem Snapshot (src/lib/api.ts, IS_DEMO),
 * Hash-Routing, alle Assets eingebettet. Aufruf über `pnpm demo:html` im Repo-Wurzelverzeichnis.
 */
import { mergeConfig } from 'vite';
import base from './vite.config';

export default mergeConfig(base, {
  base: './',
  define: { 'import.meta.env.VITE_DEMO': JSON.stringify('1') },
  build: {
    outDir: 'dist-demo',
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    modulePreload: false,
    chunkSizeWarningLimit: 100_000,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
