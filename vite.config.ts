import { defineConfig } from 'vite';

// In dev, serve /api/token from the same handler Vercel runs in production.
export default defineConfig({
  plugins: [{
    // Start fetching the 3D café (three.js) with the page itself, not after the app script has run.
    name: 'preload-cafe',
    apply: 'build',
    transformIndexHtml(html, ctx) {
      const chunk: any = Object.values(ctx.bundle || {}).find((c: any) => c.type === 'chunk' && c.name === 'cafe');
      return chunk && ctx.filename.endsWith('index.html') ? html.replace('</head>', `  <link rel="modulepreload" href="/${chunk.fileName}" />\n</head>`) : html;
    },
  }, {
    name: 'local-api',
    configureServer(server) {
      for (const name of ['token', 'usage', 'account', 'admin', 'config']) server.middlewares.use(`/api/${name}`, async (req, res) => {
        const mod = await server.ssrLoadModule(`/api/${name}.ts`);
        req.url = req.originalUrl; // keep ?op= for the handler
        await mod.default(req, res);
      });
      server.middlewares.use((req, res, next) => { if (req.url?.startsWith('/owner')) { res.statusCode = 301; res.setHeader('location', '/' + (req.url.split('?')[1] ? '?' + req.url.split('?')[1] : '')); return res.end(); } if (req.url === '/admin') req.url = '/admin.html'; next(); });
    },
  }],
  build: { rollupOptions: { input: { main: 'index.html', admin: 'admin.html' } } },
});
