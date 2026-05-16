import { defineConfig } from 'vite';

/**
 * Vite Config — TMA Metaverse Client
 *
 * Прокси /api и /healthz на бэкенд (localhost:3001).
 * В prod на Amvera оба сервиса будут на одном домене — прокси не нужен.
 */
export default defineConfig({
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target:      'http://localhost:3001',
        changeOrigin: true,
      },
      '/healthz': {
        target:      'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
  build: {
    target: 'es2020',
  },
});
