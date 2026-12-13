import { defineConfig } from 'vite';

// In dev, serve /api/token from the same handler Vercel runs in production.
export default defineConfig({
  plugins: [{
    name: 'local-api',
    configureServer(server) {
      for (const name of ['token', 'usage']) server.middlewares.use(`/api/${name}`, async (req, res) => {
        const mod = await server.ssrLoadModule(`/api/${name}.ts`);
        await mod.default(req, res);
      });
    },
  }],
});
