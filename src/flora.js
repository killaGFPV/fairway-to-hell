/**
 * Which trees a course grows. A biome is a weighted mix of tree species; the hole generator picks one species for every lush tree it places
 * (from that spot's own random stream, so the positions of the trees never depend on the biome, only which tree stands there).
 *
 *   classic      the game's original lush tree (the procedural one in props.js)
 *   gum, fig, hoop, palm, jacaranda, paperbark, cypress   the Blender-made trees (blender/trees.py, public/models/trees.*)
 *
 * Real courses grow what their real counterparts do (see realcourses.js); a random course picks a biome at random; a course without one gets "mixed".
 * The trees are scenery: they do not change a course's leaderboard key (their collision sizes differ a little between species, but not what the course is).
 */
export const SPECIES = ['classic', 'gum', 'fig', 'hoop', 'palm', 'jacaranda', 'paperbark', 'cypress'];

export const BIOMES = {
  mixed: { label: 'Mixed', w: { classic: 4, gum: 1.5, fig: 1, hoop: 1, palm: 1, jacaranda: 1, paperbark: 1, cypress: 1 } },
  classic: { label: 'Classic', w: { classic: 1 } },
  subtropical: { label: 'Subtropical (Brisbane)', w: { gum: 3, fig: 2, hoop: 2, palm: 2, jacaranda: 1.5, paperbark: 2, classic: 0.5 } },
  pines: { label: 'Pines (parkland)', w: { hoop: 5, classic: 2, jacaranda: 0.5 } },
  coastal: { label: 'Coastal cypress', w: { cypress: 5, hoop: 2, classic: 1 } },
  palms: { label: 'Palms & oaks', w: { palm: 4, fig: 2, classic: 2, paperbark: 1 } },
};
export const BIOME_IDS = Object.keys(BIOMES);
export const DEFAULT_BIOME = 'mixed';
export const RANDOM_BIOMES = ['mixed', 'subtropical', 'pines', 'coastal', 'palms', 'classic'];

export const cleanBiome = (b) => (Object.prototype.hasOwnProperty.call(BIOMES, b) ? b : DEFAULT_BIOME);
/** A biome for a random course, drawn from `rng` (a function returning 0..1). */
export const randomBiome = (rng) => RANDOM_BIOMES[Math.min(RANDOM_BIOMES.length - 1, Math.floor(rng() * RANDOM_BIOMES.length))];

const tables = {};
for (const [id, b] of Object.entries(BIOMES)) {
  const ids = Object.keys(b.w), total = ids.reduce((a, k) => a + b.w[k], 0);
  let acc = 0;
  tables[id] = ids.map((k) => ({ id: k, upTo: (acc += b.w[k] / total) }));
}

/** The species for a tree, from a biome and a random number r in [0, 1). */
export function pickSpecies(biome, r) {
  const t = tables[cleanBiome(biome)];
  for (const e of t) if (r < e.upTo) return e.id;
  return t[t.length - 1].id;
}
