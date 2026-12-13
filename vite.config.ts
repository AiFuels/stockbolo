import { defineConfig } from 'vite';

// In dev, serve /api/token from the same handler Vercel runs in production.
export default defineConfig({
  plugins: [{
    name: 'local-api',
    configureServer(server) {
      server.middlewares.use('/api/token', async (req, res) => {
        const mod = await server.ssrLoadModule('/api/token.ts');
        await mod.default(req, res);
      });
    },
  }],
});
