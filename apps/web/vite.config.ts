import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// In dev, Vite serves the UI and forwards API and auth calls to the Node server (npm run dev).
export default defineConfig({
  plugins: [preact()],
  server: {
    proxy: {
      '/api': 'http://localhost:8787',
      '/auth': 'http://localhost:8787',
      '/share': 'http://localhost:8787',
      '/grader': 'http://localhost:8787',
    },
  },
  build: { target: 'es2022', sourcemap: true },
});
