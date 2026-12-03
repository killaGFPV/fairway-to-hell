// Rebuilds every character (models, rigs, animation clips) and the trees in Blender and writes public/models/*.glb + .json and blender/src/*.blend.
//   npm run models                       (finds Blender automatically; or set BLENDER=C:\path\to\blender.exe)
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

function findBlender() {
  if (process.env.BLENDER && existsSync(process.env.BLENDER)) return process.env.BLENDER;
  const candidates = [];
  for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs')]) {
    const dir = base && join(base, 'Blender Foundation');
    if (dir && existsSync(dir)) for (const d of readdirSync(dir)) candidates.push(join(dir, d, 'blender.exe'));
  }
  candidates.push('/Applications/Blender.app/Contents/MacOS/Blender', '/usr/bin/blender', '/usr/local/bin/blender', 'blender');
  return candidates.find((c) => c === 'blender' || existsSync(c));
}

const blender = findBlender();
if (!blender) { console.error('Blender not found. Install it from blender.org or set BLENDER to its executable.'); process.exit(1); }
console.log('Blender:', blender);
for (const script of ['golfer.py', 'enemies.py', 'trees.py']) {          // (trees.py takes its three levels of detail from its own table and ignores --subs)
  console.log(`\n== ${script}`);
  const r = spawnSync(blender, ['-b', '--factory-startup', '-P', join(here, script), '--', '--out', join(root, 'public', 'models'), '--subs', '1,2', '--blend', join(here, 'src')], { stdio: 'inherit' });
  if (r.status !== 0) { console.error(`${script} failed`); process.exit(r.status || 1); }
}
console.log('\nModels rebuilt in public/models');
