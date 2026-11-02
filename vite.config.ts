import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths so the built app loads from file:// inside Electron.
  base: './',
  build: {
    outDir: 'dist',
    // noVNC uses top-level await for its optional codecs.
    target: 'es2022',
  },
  optimizeDeps: {
    esbuildOptions: { target: 'es2022' },
  },
  server: { port: 5173, strictPort: true },
});
