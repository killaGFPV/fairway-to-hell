// What kind of device is this? Phones and tablets get touch controls and a lighter default look.
const has = (q) => typeof matchMedia === 'function' && matchMedia(q).matches;

/** True when the primary input is a finger (phones, tablets), not a mouse. */
export const coarsePointer = () => has('(pointer: coarse)');

/** Graphics preset: ?q= in the address, then the player's saved choice, then "Performance" on touch devices and "High" elsewhere. */
export function defaultQuality() {
  if (typeof location === 'undefined') return 'high';
  return new URLSearchParams(location.search).get('q') || localStorage.getItem('fth_q') || (coarsePointer() ? 'low' : 'high');
}
