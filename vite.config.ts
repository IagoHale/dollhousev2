import { defineConfig } from 'vite';
import { attachRoomServer } from './server/rooms.mjs';

export default defineConfig({
  plugins: [
    {
      name: 'caixa-rooms',
      configureServer(server) {
        if (server.httpServer) attachRoomServer(server.httpServer);
      },
      configurePreviewServer(server) {
        if (server.httpServer) attachRoomServer(server.httpServer);
      },
    },
  ],
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    // O Three.js é o núcleo do app; o chunk principal fica em ~200 kB gzip.
    chunkSizeWarningLimit: 850,
  },
});
