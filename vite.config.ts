import { defineConfig } from 'vite';

// In dev, serve /api/token from the same handler Vercel runs in production.
export default defineConfig({
  plugins: [{
    name: 'local-api',
    configureServer(server) {
      for (const name of ['token', 'usage', 'account', 'admin', 'config']) server.middlewares.use(`/api/${name}`, async (req, res) => {
        const mod = await server.ssrLoadModule(`/api/${name}.ts`);
        req.url = req.originalUrl; // keep ?op= for the handler
        await mod.default(req, res);
      });
      for (const page of ['owner', 'admin']) server.middlewares.use((req, _res, next) => { if (req.url === `/${page}`) req.url = `/${page}.html`; next(); });
    },
  }],
  build: { rollupOptions: { input: { main: 'index.html', owner: 'owner.html', admin: 'admin.html' } } },
});
