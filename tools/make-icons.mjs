// Draws the app icon (a voxel flag on a green hill over lava) and writes it as an SVG and as PNGs.   node tools/make-icons.mjs
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const N = 16;
const P = { _: [28, 10, 13], s: [42, 12, 16], g: [58, 138, 58], G: [90, 184, 74], d: [30, 90, 40], b: [234, 223, 200], r: [224, 48, 30], R: [255, 122, 58], w: [255, 255, 255], l: [255, 90, 31], L: [255, 170, 60] };
const rows = [
  'ssssssssssssssss',
  'ssssssssssssssss',
  'sssssssbRRrssss_',
  'sssssssbRRRrrsss',
  'sssssssbRRRrssss',
  'ssssssssb rrssss'.replace(' ', 'r'),
  'sssssssssbsssss_',
  'sssssssssbssssss',
  'sssssssssbssssss',
  'ssssssssGbGsssss',
  'ssssGGGGGGGGGGss',
  'sGGGGgggwgggggGG',
  'GgggggggggggggggG'.slice(0, 16),
  'ddgggggggggggggd',
  'llLllddgggddllLl',
  'LlllLllllllLllll',
].map((r) => r.padEnd(N, 's'));
const at = (x, y) => P[rows[y][x]] || P.s;

function png(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const c = at(Math.floor((x / size) * N), Math.floor((y / size) * N));
      raw.set(c, y * (size * 3 + 1) + 1 + x * 3);
    }
  }
  const chunk = (type, data) => {
    const t = Buffer.from(type), len = Buffer.alloc(4), crc = Buffer.alloc(4);
    len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([t, data])) >>> 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${N} ${N}" shape-rendering="crispEdges">`;
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) svg += `<rect x="${x}" y="${y}" width="1" height="1" fill="rgb(${at(x, y)})"/>`;
writeFileSync('public/icon.svg', svg + '</svg>\n');
for (const s of [180, 192, 512]) writeFileSync(`public/icon-${s}.png`, png(s));
console.log('wrote public/icon.svg and icon-180/192/512.png');
