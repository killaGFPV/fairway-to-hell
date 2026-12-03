import { loadAssets } from './assets.js';
import { loadTreeAssets } from './treeassets.js';

/**
 * Fetch the Blender-made characters (and trees). Each quality preset loads the levels of detail it can afford:
 *   Performance: golfer LOD 1 (2.4 cm voxels), creatures LOD 1-2     High: golfer LOD 0 (1.45 cm), creatures LOD 0-2     Ultra: the same, full range
 * (`golferLod` overrides the golfer's level, for testing.)
 */
export async function preloadModels(quality = 'high', golferLod, levels) {
  const base = (import.meta.env?.BASE_URL || '/').replace(/\/$/, '') + '/models';
  const gl = golferLod ?? (quality === 'low' ? 1 : 0);
  const lv = levels ?? (quality === 'low' ? [1, 2] : [0, 1, 2]);
  await loadAssets(base, [
    ['golfer', `golfer.l${gl}.glb`, 'golfer.json'],
    ['clubs', `clubs.l${gl}.glb`, 'golfer.json'],
    ...['zombie', 'brute', 'crawler', 'hound', 'wraith'].flatMap((n) => lv.map((l) => [`${n}:${l}`, `${n}.l${l}.glb`, 'undead.json'])),
  ]);
  // the Blender trees: a phone skips the finest level. Optional: without them the game grows its classic tree only.
  await loadTreeAssets(base, quality === 'low' ? ['mid', 'far'] : ['hi', 'mid', 'far']);
}
