// Test helper: load the Blender-made characters from public/models into the asset registry (what the browser does with fetch).
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseGLB, registerAsset, hasAsset } from '../src/assets.js';

const dir = fileURLToPath(new URL('../public/models/', import.meta.url));
const toArrayBuffer = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const UNDEAD = ['zombie', 'brute', 'crawler', 'hound', 'wraith'];

async function register(name, file, metaFile) {
  if (hasAsset(name)) return;
  const glb = dir + file;
  if (!existsSync(glb)) throw new Error(`missing ${glb}: run "npm run models" (Blender)`);
  const meta = metaFile && existsSync(dir + metaFile) ? JSON.parse(readFileSync(dir + metaFile, 'utf8')) : null;
  registerAsset(name, await parseGLB(toArrayBuffer(readFileSync(glb))), meta);
}

/**
 * which: 'golfer' | 'clubs' | 'zombie' | 'brute' | 'crawler' | 'hound' | 'wraith'.
 * The golfer/clubs load at `golferLod`; creatures load every level in `levels` (registered as "zombie:1" etc, like the game does).
 */
export async function loadTestAssets(_unused = 1, which = ['golfer', 'clubs'], golferLod = 1, levels = [1, 2]) {
  for (const n of which) {
    if (n === 'golfer') await register('golfer', `golfer.l${golferLod}.glb`, 'golfer.json');
    else if (n === 'clubs') await register('clubs', `clubs.l${golferLod}.glb`, 'golfer.json');
    else if (UNDEAD.includes(n)) for (const l of levels) await register(`${n}:${l}`, `${n}.l${l}.glb`, 'undead.json');
    else throw new Error('unknown asset ' + n);
  }
}
/** The Blender trees at the given levels, registered as "trees:hi" etc. with trees.json as their metadata (what src/treeassets.js loadTreeAssets does). */
export async function loadTestTrees(levels = ['hi', 'mid', 'far']) {
  for (const l of levels) await register(`trees:${l}`, `trees.${l}.glb`, 'trees.json');
}
export const modelsDir = dir;
