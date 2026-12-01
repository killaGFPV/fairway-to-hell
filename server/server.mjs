import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { networkInterfaces } from 'node:os';
import { existsSync } from 'node:fs';
import { createApp } from './app.mjs';

/**
 * Stand-alone server: the built game (dist/), the course library and the multiplayer relay on one port.
 *   npm run build && npm run server          (PORT=8080 by default)
 * Put it on a machine your friends can reach (port-forward, a VPS, or a tunnel such as `cloudflared tunnel`) and
 * send them its address: the game connects back to the same host.
 */
const here = dirname(fileURLToPath(import.meta.url));
const port = +(process.env.PORT || process.argv[2] || 8080);
const dist = join(here, '..', 'dist');
const dataDir = process.env.DATA_DIR || join(here, 'data');          // point this at a persistent disk/volume on a host that wipes its filesystem on restart
if (!existsSync(join(dist, 'index.html'))) console.warn('! dist/ not found – run "npm run build" first (the API and multiplayer still work).');

const app = createApp({ dataFile: join(dataDir, 'courses.json'), staticDir: existsSync(dist) ? dist : null, log: (...a) => console.log(new Date().toLocaleTimeString(), ...a) });
const server = createServer((req, res) => app.handle(req, res));
app.attach(server, { strict: true });
server.listen(port, '0.0.0.0', () => {
  console.log(`Fairway to Hell server on port ${port}`);
  console.log(`  this machine:  http://localhost:${port}`);
  for (const list of Object.values(networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log(`  your network:  http://${a.address}:${port}`);
});
const stop = () => { app.close(); server.close(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);

