import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The web app lives in web/; it imports ../shared (ABIs, networks, ink geometry). /api goes to the server.
export default defineConfig({
  root: 'web',
  plugins: [react()],
  server: {
    port: 5180,
    proxy: { '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false, xfwd: true } },
    fs: { allow: ['..'] },
  },
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false },
});
