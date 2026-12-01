import { setVoxelDetail, makeVoxelMaterial } from '../src/voxel.js';
for (const sub of [1, 2]) {
  setVoxelDetail(sub);
  const { PropField, makePinModel } = await import('../src/props.js?s=' + sub);
  const { Golfer } = await import('../src/golfer.js?s=' + sub);
  let t0 = performance.now();
  const pf = new PropField({ shadows: true });
  const tProps = performance.now() - t0;
  const verts = (g) => g.attributes.position.count;
  const sum = (arr) => arr.reduce((n, g) => n + verts(g), 0) / arr.length;
  t0 = performance.now();
  const pin = makePinModel();
  const tPin = performance.now() - t0;
  t0 = performance.now();
  const { loadTestAssets } = await import('./_assets.mjs?s=' + sub); const { registerAsset: _r } = await import('../src/assets.js'); await loadTestAssets(sub === 1 ? 1 : 2);
  const gf = new Golfer(makeVoxelMaterial());
  const tG = performance.now() - t0;
  let gv = 0; gf.root.traverse((o) => { if (o.isMesh) gv += verts(o.geometry); });
  console.log(`detail ${sub}: props built ${tProps.toFixed(0)}ms | lush tree verts lo ${sum(pf.geo.treeLush).toFixed(0)} hi ${sum(pf.geoHi.treeLush).toFixed(0)} far ${sum(pf.geoFar.treeLush).toFixed(0)} | dead lo ${sum(pf.geo.treeDead).toFixed(0)} hi ${sum(pf.geoHi.treeDead).toFixed(0)} | pin ${verts(pin.pole) + verts(pin.flag)} verts (${tPin.toFixed(0)}ms) | golfer ${gv} verts (${tG.toFixed(0)}ms)`);
}

