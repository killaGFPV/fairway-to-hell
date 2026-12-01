/**
 * How a golfer and their clubs can look. A "look" is four small integers (outfit, skin, hair, clubs) so it is cheap to
 * store, send to other players, and rebuild identically in every browser.
 *
 * The first outfit is the reference golfer: white cap, sky-blue zip polo, white knee-length shorts, brown belt,
 * white shoes, one white glove.
 */
export const OUTFITS = [
  { name: 'Azure', polo: 0x2aa6d8, trim: 0x74cdee, zip: 0xd8f0fa, shorts: 0xf2f2ee, belt: 0x6a4a2a, buckle: 0xc8c8c0, cap: 0xf4f4f0, shoe: 0xf4f4f0, shoeAcc: 0x8a8e94, glove: 0xf4f4f0 },
  { name: 'Ember', polo: 0xd8452a, trim: 0xff8a60, zip: 0xffd0b8, shorts: 0x2a2a30, belt: 0x1a1a1e, buckle: 0xc8c8c0, cap: 0x1a1a1e, shoe: 0xf0ece4, shoeAcc: 0xd8452a, glove: 0xf4f4f0 },
  { name: 'Fairway', polo: 0x2f9a52, trim: 0x78d090, zip: 0xd0f0d8, shorts: 0xd9c9a0, belt: 0x5a3a20, buckle: 0xc8b070, cap: 0xf4f4f0, shoe: 0xf4f4f0, shoeAcc: 0x2f9a52, glove: 0xf4f4f0 },
  { name: 'Royal', polo: 0x3a52c8, trim: 0x8aa0f0, zip: 0xd0d8fa, shorts: 0x1d2a4a, belt: 0x20202a, buckle: 0xc8c8c0, cap: 0xf4f4f0, shoe: 0xe8e8f0, shoeAcc: 0x3a52c8, glove: 0xf4f4f0 },
  { name: 'Sunburst', polo: 0xeab62a, trim: 0xffe070, zip: 0xfff4c0, shorts: 0xf2f2ee, belt: 0x6a4a2a, buckle: 0xc8c8c0, cap: 0x22222a, shoe: 0xf4f4f0, shoeAcc: 0xeab62a, glove: 0xf4f4f0 },
  { name: 'Violet', polo: 0x8a4ac8, trim: 0xc090f0, zip: 0xe8d8fa, shorts: 0x9a9aa4, belt: 0x2a2a34, buckle: 0xc8c8c0, cap: 0x2a2a34, shoe: 0xf0f0f4, shoeAcc: 0x8a4ac8, glove: 0xf4f4f0 },
  { name: 'Rose', polo: 0xe86a8a, trim: 0xffa8c0, zip: 0xffe0ea, shorts: 0xf2f2ee, belt: 0x8a5a4a, buckle: 0xd8c8b0, cap: 0xf4f4f0, shoe: 0xf4f0f0, shoeAcc: 0xe86a8a, glove: 0xf4f4f0 },
  { name: 'Noir', polo: 0x24242c, trim: 0x4a4a58, zip: 0x6a6a78, shorts: 0x5a5a64, belt: 0x0e0e12, buckle: 0x9a9aa4, cap: 0x14141a, shoe: 0x2a2a30, shoeAcc: 0xb02020, glove: 0x14141a },
];
export const SKINS = [
  { name: 'Fair', c: 0xe6bd9a }, { name: 'Tan', c: 0xcb9468 }, { name: 'Brown', c: 0x94603c }, { name: 'Deep', c: 0x5e3b28 },
];
export const HAIRS = [
  { name: 'Brown', c: 0x3a2416 }, { name: 'Black', c: 0x121214 }, { name: 'Auburn', c: 0x8a4a22 }, { name: 'Blond', c: 0xd8b868 }, { name: 'Grey', c: 0x9a9a9e }, { name: 'Shaved', c: null },
];
export const CLUBSETS = [
  { name: 'Pearl', shaft: 0x9aa0ac, head: 0xf0f0ec, crown: 0xffffff, accent: 0x2aa6d8, grip: 0x1c1c20 },
  { name: 'Carbon', shaft: 0x44444c, head: 0x22252b, crown: 0x30343c, accent: 0xff4a10, grip: 0x101012 },
  { name: 'Chrome', shaft: 0xaab0bc, head: 0xb8bcc4, crown: 0xd0d4dc, accent: 0x3a52c8, grip: 0x28282e },
  { name: 'Crimson', shaft: 0xb8bcc4, head: 0xb82a2a, crown: 0xd84040, accent: 0xffffff, grip: 0x1c1c20 },
  { name: 'Gold', shaft: 0xe8c868, head: 0xd8a830, crown: 0xf0c850, accent: 0x22252b, grip: 0x3a2814 },
  { name: 'Toxic', shaft: 0x6a7a70, head: 0x2a8a4a, crown: 0x40c068, accent: 0xd8ff60, grip: 0x14201a },
];

const LIMITS = { o: OUTFITS.length, s: SKINS.length, h: HAIRS.length, c: CLUBSETS.length };
export const defaultLook = () => ({ o: 0, s: 0, h: 0, c: 0 });

/** Anything (including junk from the network) -> a valid look. */
export function sanitizeLook(l) {
  const out = defaultLook();
  if (l && typeof l === 'object') for (const k of Object.keys(LIMITS)) { const v = Math.floor(+l[k]); if (Number.isFinite(v) && v >= 0 && v < LIMITS[k]) out[k] = v; }
  return out;
}
export const lookKey = (l) => `${l.o}.${l.s}.${l.h}.${l.c}`;
export function randomLook(rng = Math.random) {
  return { o: Math.floor(rng() * LIMITS.o), s: Math.floor(rng() * LIMITS.s), h: Math.floor(rng() * LIMITS.h), c: Math.floor(rng() * LIMITS.c) };
}

const KEY = 'fth_look';
export function loadLook() {
  try { return sanitizeLook(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch { return defaultLook(); }
}
export function saveLook(l) { try { localStorage.setItem(KEY, JSON.stringify(sanitizeLook(l))); } catch { /* private mode */ } }

// ---- palettes: what colour each slot of the Blender golfer (blender/golfer.py) and clubs gets for a look ----
const rgb = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const dim = (c, f) => c.map((v) => Math.min(255, v * f));

/** `slots` is the name -> index table from golfer.json. Returns an array indexed by slot. */
export function golferPalette(look, slots) {
  const O = OUTFITS[look.o], skin = rgb(SKINS[look.s].c), hairHex = HAIRS[look.h].c;
  const by = {
    polo: rgb(O.polo), trim: rgb(O.trim), zip: rgb(O.zip), belt: rgb(O.belt), buckle: rgb(O.buckle), shorts: rgb(O.shorts), cap: rgb(O.cap),
    shoe: rgb(O.shoe), shoe_acc: rgb(O.shoeAcc), glove: rgb(O.glove), skin,
    hair: hairHex === null ? dim(skin, 0.9) : rgb(hairHex),           // "shaved": the scalp, a shade darker than the face
    eye: rgb(0x2a1a14), mouth: rgb(0xa8685a), dark: rgb(0x3a3a44), strap: rgb(0x20202a),
    // the golf bag takes its colour from the outfit; clubs in it are metal with head covers in the trim colour
    bag: dim(rgb(O.polo), 0.5), bag_trim: rgb(O.trim), cover: rgb(O.polo), metal: rgb(0xc4c8d0), bstrap: rgb(0x26262c),
  };
  const out = [];
  for (const [name, i] of Object.entries(slots)) out[i] = by[name];
  return out;
}

export function clubPalette(look, slots) {
  const S = CLUBSETS[look.c];
  const by = { grip: rgb(S.grip), shaft: rgb(S.shaft), head: rgb(S.head), crown: rgb(S.crown), accent: rgb(S.accent) };
  const out = [];
  for (const [name, i] of Object.entries(slots)) out[i] = by[name];
  return out;
}
