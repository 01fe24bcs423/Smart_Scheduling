import { defineConfig } from 'vite';

const backend = process.env.BACKEND_URL || 'http://127.0.0.1:5000';

export default defineConfig({
  server: {
    proxy: {
      '/api': { target: backend, changeOrigin: true },
      '/login': { target: backend, changeOrigin: true },
      '/register': { target: backend, changeOrigin: true },
      '/logout': { target: backend, changeOrigin: true },
    },
  },
});
