import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createApp } from './server/app.mjs';

const here = dirname(fileURLToPath(import.meta.url));

/** Mounts the course library (/api) and the multiplayer relay (/ws) on Vite's own server, so `npm run dev` is a full game server. */
function multiplayer() {
  let app = null;
  const mount = (server) => {
    app ||= createApp({ dataFile: join(here, 'server', 'data', 'courses.json'), log: (...a) => console.log('[mp]', ...a) });
    server.middlewares.use((req, res, next) => app.handle(req, res, next));
    app.attach(server.httpServer);
    server.httpServer?.on('close', () => app.close());
  };
  return { name: 'fth-multiplayer', configureServer: mount, configurePreviewServer: mount };
}

export default {
  plugins: [multiplayer()],
  // listen on the network, not just localhost, so friends on the same Wi-Fi can open http://<your-ip>:5173
  server: { host: true, port: 5173, strictPort: false },
  preview: { host: true },
};
