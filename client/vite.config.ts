import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // SSE (/api/events) is proxied like any other request.
    proxy: { '/api': { target: 'http://localhost:3001', changeOrigin: true } },
  },
});
