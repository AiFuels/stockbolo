import { defineConfig } from 'vite';

// Dev runs the same backend as Cloud Run: start `npm run dev:server` (server/server.mjs on :8080)
// next to `npm run dev`, and Vite forwards /api and the /live WebSocket to it.
const BACKEND = process.env.DEV_BACKEND || 'http://localhost:8080';

export default defineConfig({
  plugins: [{
    name: 'pages',
    configureServer(server) {
      // Mirror the server's clean URLs: /owner redirects to /, /admin serves admin.html.
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith('/owner')) { const q = req.url.split('?')[1]; res.statusCode = 301; res.setHeader('location', '/' + (q ? '?' + q : '')); return res.end(); }
        if (req.url === '/admin') req.url = '/admin.html';
        next();
      });
    },
  }],
  server: {
    proxy: {
      '/api': { target: BACKEND, xfwd: true }, // xfwd: the server sees http, so /api/token hands back a ws:// URL
      '/live': { target: BACKEND, ws: true },
    },
  },
  build: { rollupOptions: { input: { main: 'index.html', admin: 'admin.html' } } },
});
