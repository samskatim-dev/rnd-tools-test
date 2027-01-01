import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  base: './',
  resolve: { dedupe: ['three'] },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 6000,
    rollupOptions: {
      input: {
        main: resolve(process.cwd(), 'index.html'),
        t1: resolve(process.cwd(), 't1/index.html'),
        t2: resolve(process.cwd(), 't2/index.html'),
        t3: resolve(process.cwd(), 't3/index.html'),
      },
    },
  },
  server: { fs: { strict: false } },
});
