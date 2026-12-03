"""
Trees: seven Australian / seaside species, two individuals each, sculpted as signed-distance shapes and sampled on voxel grids at
three levels of detail (the very same shapes re-sampled, like the golfer).

  blender -b --factory-startup -P blender/trees.py -- --out public/models --blend blender/src [--preview blender/previews]

Writes public/models/trees.{hi,mid,far}.glb (one static mesh per tree, named <species>_v<k>, all at the origin), public/models/
trees.json (levels, palette slots, palettes, collision sizes, stats) and blender/src/trees.<level>.blend. With --preview DIR it also
renders contact sheets with real colours (Workbench) for reviewing the models. Extra flags: --only gum,fig (preview only, no export),
--verify (after exporting, re-import the GLBs and check them).

Game space: +x left, +y up, +z forward; the origin is the centre of the trunk base, the ground is y = 0. The voxel grid's lowest plane
is 0.1 m below the ground, so roots and trunk bases sit a little into the terrain. Vertex format as in sculpt.py: COLOR_0 = (palette
slot, baked light, jitter, packed corner/texture/glow). Foliage uses TEX['LEAF'] (the game's wind shader slides those voxels), bark
TEX['WOOD'].
"""
import math, os, sys, json, time
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
from mathutils import Vector
from voxlib import TEX, FACES, CORNERS, _mesh_from_arrays
from sculpt import capsule, vnoise

LEVELS = {'hi': 0.25, 'mid': 0.45, 'far': 0.8}          # voxel size per level of detail (metres)
ALIGN = {'hi': 0.0, 'mid': 0.0, 'far': 0.5}             # where the trunk axis sits on the x/z lattice: 0 = on a grid line (an even trunk), 0.5 = in the middle of a column (one voxel wide in the distance)
BUDGET = {'hi': 6500, 'mid': 2000, 'far': 650}          # quads per tree (guide; the game's classic tree is about 8000 / 2000 / 500)
GROUND = -0.1                                           # the grid's lowest plane: trunk bases dip 0.1 m into the terrain
HALF = 6.0                                              # grid half-width (m): nothing can reach further than this from the trunk
TOP = 16.0
UP = np.array([0.0, 1.0, 0.0])

SPECIES = ['gum', 'fig', 'hoop', 'palm', 'jacaranda', 'paperbark', 'cypress']
LABELS = {'gum': 'Ghost gum', 'fig': 'Moreton Bay fig', 'hoop': 'Hoop pine', 'palm': 'Cabbage palm', 'jacaranda': 'Jacaranda',
          'paperbark': 'Paperbark', 'cypress': 'Monterey cypress'}
SLOTS = {
    'gum': ['bark', 'bark_dark', 'bark_light', 'twig', 'leaf_a', 'leaf_b', 'leaf_c', 'leaf_dark'],
    'fig': ['bark', 'bark_dark', 'bark_light', 'root', 'leaf_a', 'leaf_b', 'leaf_c', 'leaf_dark', 'fruit'],
    'hoop': ['bark', 'bark_dark', 'bark_light', 'branch', 'leaf_a', 'leaf_b', 'leaf_c', 'leaf_dark'],
    'palm': ['bark', 'bark_dark', 'bark_light', 'crown', 'frond_a', 'frond_b', 'frond_c', 'frond_dry', 'fruit'],
    'jacaranda': ['bark', 'bark_dark', 'bark_light', 'leaf', 'leaf_b', 'bloom_a', 'bloom_b', 'bloom_c'],
    'paperbark': ['bark', 'bark_dark', 'bark_peel', 'leaf_a', 'leaf_b', 'leaf_c', 'leaf_dark', 'brush'],
    'cypress': ['bark', 'bark_dark', 'bark_light', 'deadwood', 'leaf_a', 'leaf_b', 'leaf_c', 'leaf_dark'],
}
PALETTES = {
    'gum': {
        'lush': dict(bark='#ece6d6', bark_dark='#b8ae9a', bark_light='#faf8f0', twig='#c8b49c', leaf_a='#5fae7c', leaf_b='#4c9a72', leaf_c='#98d39a', leaf_dark='#3f8265'),
        'dry': dict(bark='#e4dac4', bark_dark='#a99c84', bark_light='#f4efe2', twig='#b89c7e', leaf_a='#9cab62', leaf_b='#86934f', leaf_c='#c6cc8c', leaf_dark='#6c7444'),
    },
    'fig': {
        'lush': dict(bark='#948f83', bark_dark='#6c685e', bark_light='#b0ab9d', root='#857f72', leaf_a='#2f9c3e', leaf_b='#26843a', leaf_c='#5cc24e', leaf_dark='#1f6e35', fruit='#ff8a2a'),
        'dry': dict(bark='#8e8678', bark_dark='#655f55', bark_light='#a8a090', root='#7d7568', leaf_a='#6f9634', leaf_b='#5e822e', leaf_c='#a3b84e', leaf_dark='#4b6a29', fruit='#ff6a1a'),
    },
    'hoop': {
        'lush': dict(bark='#82684f', bark_dark='#5c4a39', bark_light='#a08468', branch='#6e5643', leaf_a='#2b8f4a', leaf_b='#227c41', leaf_c='#4bb05a', leaf_dark='#1b6638'),
        'dry': dict(bark='#7c6650', bark_dark='#584838', bark_light='#9a8066', branch='#6a5442', leaf_a='#5e8a3c', leaf_b='#4f7834', leaf_c='#8aa850', leaf_dark='#3f612c'),
    },
    'palm': {
        'lush': dict(bark='#a8957a', bark_dark='#786950', bark_light='#c6b496', crown='#80924c', frond_a='#48b046', frond_b='#389b3f', frond_c='#82d35a', frond_dry='#bb9550', fruit='#ff8c1a'),
        'dry': dict(bark='#a28e72', bark_dark='#73644c', bark_light='#bfac8e', crown='#8c8a48', frond_a='#93a648', frond_b='#7d903e', frond_c='#bcc566', frond_dry='#b08442', fruit='#ff6a12'),
    },
    'jacaranda': {
        'lush': dict(bark='#5e4a3d', bark_dark='#40322a', bark_light='#7c6352', leaf='#52a442', leaf_b='#3f8c3c', bloom_a='#9d74ea', bloom_b='#8058d4', bloom_c='#caa8fa'),
        'dry': dict(bark='#5a4a3e', bark_dark='#3e322a', bark_light='#766252', leaf='#7f9a3e', leaf_b='#6a8436', bloom_a='#a68cc4', bloom_b='#8a70ae', bloom_c='#c8b4dc'),
    },
    'paperbark': {
        'lush': dict(bark='#f0e8d6', bark_dark='#cdbd9e', bark_peel='#bc8f68', leaf_a='#2f9545', leaf_b='#267e3e', leaf_c='#55b452', leaf_dark='#1f6a38', brush='#cc472c'),
        'dry': dict(bark='#e8dcc4', bark_dark='#c2ae8c', bark_peel='#ad7f5a', leaf_a='#6a8f3a', leaf_b='#597b33', leaf_c='#93ad55', leaf_dark='#46632b', brush='#b34a2c'),
    },
    'cypress': {
        'lush': dict(bark='#735a4a', bark_dark='#4d3c33', bark_light='#927866', deadwood='#bdb3a2', leaf_a='#2e8946', leaf_b='#24743d', leaf_c='#4fa452', leaf_dark='#1c5d33'),
        'dry': dict(bark='#6f594a', bark_dark='#4a3b32', bark_light='#8c7564', deadwood='#c4b8a4', leaf_a='#5d7f3a', leaf_b='#4d6c32', leaf_c='#839e4e', leaf_dark='#3c5629'),
    },
}


# ------------------------------------------------------------------------------------------------ small vector helpers
def _n(v):
    v = np.asarray(v, float)
    return v / (np.linalg.norm(v) + 1e-12)


def dirv(az, elev):
    """Unit vector: azimuth `az` (radians, from +x towards +z), elevation `elev` (radians above horizontal)."""
    return np.array([math.cos(elev) * math.cos(az), math.sin(elev), math.cos(elev) * math.sin(az)])


def hdir(az):
    return np.array([math.cos(az), 0.0, math.sin(az)])


def frame(fwd, up=UP):
    """Rows: forward, (perpendicular) up, side."""
    f = _n(fwd)
    s = np.cross(f, up)
    if np.linalg.norm(s) < 1e-6:
        s = np.array([1.0, 0, 0])
    s = _n(s)
    u = np.cross(s, f)
    return np.array([f, u, s])


# ------------------------------------------------------------------------------------------------ shapes (signed distance, windowed)
class Shape:
    """A shape knows its bounding box (so it is only evaluated inside its own window of the grid) and its signed distance.
    Thin features never get thinner than k x the voxel size, so branches and fronds stay connected at every level."""

    def bbox(self, res):
        raise NotImplementedError

    def sdf(self, P, res):
        raise NotImplementedError


def pierced(P, a, b, res):
    """The voxels (cubes of side `res` centred on the grid points P) that the segment a-b passes through. That set is always connected
    face to face, so a limb is never broken however thin it is and however it lies on the grid."""
    h = 0.5 * res * 1.0001
    lo, hi = np.float32(0.0), np.float32(1.0)
    for k, sl in enumerate(((slice(None), 0, 0), (0, slice(None), 0), (0, 0, slice(None)))):
        c = P[k][sl].astype(np.float64)                     # the grid is a meshgrid: one axis of coordinates is enough
        d = float(b[k] - a[k])
        if abs(d) < 1e-9:
            t0 = np.where(np.abs(c - a[k]) <= h, 0.0, 2.0)
            t1 = np.where(np.abs(c - a[k]) <= h, 1.0, -1.0)
        else:
            u, w = (c - h - a[k]) / d, (c + h - a[k]) / d
            t0, t1 = np.minimum(u, w), np.maximum(u, w)
        shape = [1, 1, 1]
        shape[k] = len(c)
        lo = np.maximum(lo, t0.reshape(shape))
        hi = np.minimum(hi, t1.reshape(shape))
    return lo <= hi


class Cap(Shape):
    def __init__(self, a, b, ra, rb=None, k=0.62):
        self.a, self.b = np.asarray(a, float), np.asarray(b, float)
        self.ra, self.rb, self.k = ra, (ra if rb is None else rb), k

    def radii(self, res):
        return max(self.ra, self.k * res), max(self.rb, self.k * res)

    def bbox(self, res):
        r = max(max(self.radii(res)), 0.9 * res)
        return np.minimum(self.a, self.b) - r, np.maximum(self.a, self.b) + r

    def spine(self, d, P, res):
        """The capsule's distance field with the voxels its axis passes through made solid."""
        return np.where(pierced(P, self.a, self.b, res), np.float32(-1.0), d)

    def sdf(self, P, res):
        ra, rb = self.radii(res)
        return self.spine(capsule(P, self.a, self.b, ra, rb), P, res)


class FlatCap(Cap):
    """A capsule squashed to `flat` of its thickness along the unit axis `thin` (perpendicular to a-b): buttress roots."""

    def __init__(self, a, b, ra, rb, thin, flat, k=0.62):
        super().__init__(a, b, ra, rb, k)
        self.t, self.flat = _n(thin), flat

    def sdf(self, P, res):
        ra, rb = self.radii(res)
        fl = min(1.0, max(self.flat, self.k * res / max(1e-6, 0.5 * (ra + rb))))
        t = (P[0] - self.a[0]) * self.t[0] + (P[1] - self.a[1]) * self.t[1] + (P[2] - self.a[2]) * self.t[2]
        s = np.float32(1.0 / fl - 1.0)
        Q = (P[0] + t * s * self.t[0], P[1] + t * s * self.t[1], P[2] + t * s * self.t[2])
        return self.spine(capsule(Q, self.a, self.b, ra, rb), P, res)


class Ell(Shape):
    """Ellipsoid, optionally oriented (R rows = local axes) and lumpy (value-noise displacement of amplitude `amp` metres)."""

    def __init__(self, c, r, amp=0.0, scale=1.0, seed=0, k=0.7, R=None):
        self.c, self.r = np.asarray(c, float), np.asarray(r, float)
        self.amp, self.scale, self.seed, self.k = amp, scale, seed, k
        self.R = None if R is None else np.asarray(R, float)

    def rr(self, res):
        return np.maximum(self.r, self.k * res)

    def bbox(self, res):
        r = self.rr(res)
        e = r if self.R is None else np.abs(self.R).T @ r
        e = e + self.amp
        return self.c - e, self.c + e

    def sdf(self, P, res):
        r = self.rr(res)
        x, y, z = P[0] - np.float32(self.c[0]), P[1] - np.float32(self.c[1]), P[2] - np.float32(self.c[2])
        if self.R is not None:
            R = self.R.astype(np.float32)
            x, y, z = R[0, 0] * x + R[0, 1] * y + R[0, 2] * z, R[1, 0] * x + R[1, 1] * y + R[1, 2] * z, R[2, 0] * x + R[2, 1] * y + R[2, 2] * z
        k = np.sqrt((x / np.float32(r[0])) ** 2 + (y / np.float32(r[1])) ** 2 + (z / np.float32(r[2])) ** 2)
        d = (k - 1.0) * np.float32(r.min())
        if self.amp:
            d = d + np.float32(self.amp) * (vnoise(P, self.scale, self.seed) * 2 - 1)
        return d


class Union(Shape):
    def __init__(self, shapes):
        self.shapes = list(shapes)

    def bbox(self, res):
        bs = [s.bbox(res) for s in self.shapes]
        return np.min([b[0] for b in bs], 0), np.max([b[1] for b in bs], 0)

    def sdf(self, P, res):
        out = None
        for s in self.shapes:
            d = s.sdf(P, res)
            out = d if out is None else np.minimum(out, d)
        return out


class Noisy(Shape):
    def __init__(self, shape, amp, scale, seed=0):
        self.shape, self.amp, self.scale, self.seed = shape, amp, scale, seed

    def bbox(self, res):
        lo, hi = self.shape.bbox(res)
        return lo - self.amp, hi + self.amp

    def sdf(self, P, res):
        return self.shape.sdf(P, res) + np.float32(self.amp) * (vnoise(P, self.scale, self.seed) * 2 - 1)


class Clip(Shape):
    """Keep the part of `shape` where n . P <= d (n need not be unit)."""

    def __init__(self, shape, n, d):
        self.shape, self.nv, self.d = shape, _n(n), d / np.linalg.norm(n)

    def bbox(self, res):
        return self.shape.bbox(res)

    def sdf(self, P, res):
        n = self.nv.astype(np.float32)
        return np.maximum(self.shape.sdf(P, res), P[0] * n[0] + P[1] * n[1] + P[2] * n[2] - np.float32(self.d))


# ------------------------------------------------------------------------------------------------ voxel grid
def flood(mask, seed, diag=False):
    """Flood fill of `mask` from `seed`: through faces only, or (diag) through edges and corners as well."""
    r = seed & mask
    cnt = int(r.sum())
    while True:
        for _ in range(4):
            if diag:                                        # one axis after the other: the whole 3x3x3 neighbourhood
                g = r.copy()
                g[1:] |= r[:-1]; g[:-1] |= r[1:]
                h = g.copy()
                h[:, 1:] |= g[:, :-1]; h[:, :-1] |= g[:, 1:]
                g = h.copy()
                g[:, :, 1:] |= h[:, :, :-1]; g[:, :, :-1] |= h[:, :, 1:]
            else:
                g = r.copy()
                g[1:] |= r[:-1]; g[:-1] |= r[1:]
                g[:, 1:] |= r[:, :-1]; g[:, :-1] |= r[:, 1:]
                g[:, :, 1:] |= r[:, :, :-1]; g[:, :, :-1] |= r[:, :, 1:]
            r = g & mask
        c = int(r.sum())
        if c == cnt:
            return r
        cnt = c


class Grid:
    """A tree's voxel grid at one level of detail (same arrays as sculpt.Sculpt, but shapes are evaluated in their own windows)."""

    def __init__(self, name, res, seed, align=0.0):
        self.name, self.res = name, res
        nh = int(math.floor(HALF / res - align + 1e-6))
        ny = int(math.ceil((TOP - GROUND) / res))
        nx = 2 * nh + (1 if align else 0)
        self.lo = (-(nh + align) * res, GROUND, -(nh + align) * res)          # a lattice point: grid lines are at lo + n * res
        self.n = [nx, ny, nx]
        ax = [(self.lo[i] + (np.arange(self.n[i]) + 0.5) * res).astype(np.float32) for i in range(3)]
        X, Y, Z = np.meshgrid(*ax, indexing='ij')
        self.P = (X, Y, Z)
        self.occ = np.zeros(self.n, bool)
        self.slot = np.zeros(self.n, np.uint8)
        self.f = np.ones(self.n, np.float32)
        self.glow = np.zeros(self.n, np.float32)
        self.tex = np.zeros(self.n, np.uint8)
        self.rng = np.random.default_rng(seed)

    def window(self, lo, hi):
        r = self.res
        i0 = [max(0, int(math.floor((lo[i] - r - self.lo[i]) / r))) for i in range(3)]
        i1 = [min(self.n[i], int(math.ceil((hi[i] + r - self.lo[i]) / r))) for i in range(3)]
        if any(i1[i] <= i0[i] for i in range(3)):
            return None
        return tuple(slice(i0[i], i1[i]) for i in range(3))

    def apply(self, op):
        kind, shape, kw = op
        w = self.window(*shape.bbox(self.res))
        if w is None:
            return
        P = tuple(a[w] for a in self.P)
        m = shape.sdf(P, self.res) < 0
        if not m.any():
            return
        if kind == 'fill':
            self.occ[w] |= m
            self.slot[w][m] = kw['slot']
            self.tex[w][m] = TEX[kw['tex']]
            self.glow[w][m] = kw['glow']
            k = int(m.sum())
            self.f[w][m] = kw['f'] * (1 + (self.rng.random(k, dtype=np.float32) - 0.5) * 2 * kw['jit'])
        elif kind == 'carve':
            self.occ[w] &= ~m
        elif kind == 'paint':
            mm = m & self.occ[w]
            if kw.get('only') is not None:
                mm &= np.isin(self.slot[w], kw['only'])
            if kw.get('slot') is not None:
                self.slot[w][mm] = kw['slot']
            if kw.get('mul') is not None:
                self.f[w][mm] *= kw['mul']
            if kw.get('glow') is not None:
                self.glow[w][mm] = kw['glow']

    # -- clean-up -------------------------------------------------------------------------------------
    def prune(self):
        """Remove everything not connected to the trunk base (touching at an edge or a corner counts: foliage is ragged). -> voxels removed."""
        X, Z = self.P[0][:, 0, :], self.P[2][:, 0, :]
        seed = np.zeros_like(self.occ)
        seed[:, 0, :] = self.occ[:, 0, :] & (X * X + Z * Z < 1.6 ** 2)
        keep = flood(self.occ, seed, diag=True)
        lost = int((self.occ & ~keep).sum())
        self.occ = keep
        return lost

    def seal(self):
        """Fill air pockets that are closed off from the outside (their faces could never be seen). -> voxels filled."""
        air = ~self.occ
        seed = np.zeros_like(air)
        seed[0] = seed[-1] = True
        seed[:, 0] = seed[:, -1] = True
        seed[:, :, 0] = seed[:, :, -1] = True
        outside = flood(air, seed)
        cav = air & ~outside
        self.occ |= cav
        return int(cav.sum())

    # -- helpers for colouring --------------------------------------------------------------------------
    def cover_above(self, dist):
        """Fraction of the voxels within `dist` metres above each voxel that are filled (canopy self-shadowing)."""
        k = max(1, int(round(dist / self.res)))
        cs = np.cumsum(self.occ, axis=1, dtype=np.int32)
        ny = self.n[1]
        j = np.arange(ny)
        up = cs[:, np.minimum(j + k, ny - 1), :] - cs[:, j, :]
        return up.astype(np.float32) / k

    def open_above(self):
        a = np.zeros_like(self.occ)
        a[:, :-1, :] = ~self.occ[:, 1:, :]
        a[:, -1, :] = True
        return self.occ & a

    def noise(self, scale, seed, stretch=(1, 1, 1)):
        return vnoise((self.P[0] * stretch[0], self.P[1] * stretch[1], self.P[2] * stretch[2]), scale, seed)

    # -- meshing (as sculpt.Sculpt.mesh_arrays, with the ground under the grid: no faces underground, contact shadow) ------
    def mesh_arrays(self):
        occp = np.pad(self.occ, 1)
        occp[:, 0, :] = True
        res = self.res
        V, C, T = [], [], []
        base = 0
        for n, u, v, shade in FACES:
            nb = occp[1 + n[0]:1 + n[0] + self.n[0], 1 + n[1]:1 + n[1] + self.n[1], 1 + n[2]:1 + n[2] + self.n[2]]
            I = np.argwhere(self.occ & ~nb)
            if not len(I):
                continue
            i, j, k = I[:, 0], I[:, 1], I[:, 2]
            slot = self.slot[i, j, k].astype(np.float32)
            f = self.f[i, j, k]
            glow = self.glow[i, j, k]
            tex = self.tex[i, j, k].astype(np.int32)
            aos, cp = [], []
            for kk, (cu, cv) in enumerate(CORNERS):
                bx, by, bz = i + 1 + n[0], j + 1 + n[1], k + 1 + n[2]
                s1 = occp[bx + cu * u[0], by + cu * u[1], bz + cu * u[2]]
                s2 = occp[bx + cv * v[0], by + cv * v[1], bz + cv * v[2]]
                c = occp[bx + cu * u[0] + cv * v[0], by + cu * u[1] + cv * v[1], bz + cu * u[2] + cv * v[2]]
                ao = np.where(s1 & s2, 0, 3 - (s1.astype(np.int32) + s2 + c))
                aos.append(ao)
                p = np.stack([
                    (self.lo[0] + (i + 0.5 + 0.5 * n[0] + 0.5 * (cu * u[0] + cv * v[0])) * res),
                    (self.lo[1] + (j + 0.5 + 0.5 * n[1] + 0.5 * (cu * u[1] + cv * v[1])) * res),
                    (self.lo[2] + (k + 0.5 + 0.5 * n[2] + 0.5 * (cu * u[2] + cv * v[2])) * res)], 1)
                light = shade * (0.6 + 0.4 * (ao / 3.0))
                packed = (kk & 3) | ((tex & 7) << 2) | (np.round(np.clip(glow, 0, 1) * 7).astype(np.int32) << 5)
                col = np.stack([slot / 255.0, np.clip(light, 0, 1), np.clip(f - 0.5, 0, 1), packed / 255.0], 1)
                cp.append((p, col))
            m = len(i)
            verts = np.empty((m * 4, 3), np.float32)
            cols = np.empty((m * 4, 4), np.float32)
            for kk in range(4):
                verts[kk::4] = cp[kk][0]
                cols[kk::4] = cp[kk][1]
            flip = (aos[0] + aos[2]) > (aos[1] + aos[3])
            q = base + np.arange(m) * 4
            tri_a = np.where(flip[:, None], np.stack([q + 1, q + 2, q + 3], 1), np.stack([q, q + 1, q + 2], 1))
            tri_b = np.where(flip[:, None], np.stack([q + 1, q + 3, q], 1), np.stack([q, q + 2, q + 3], 1))
            V.append(verts); C.append(cols); T.append(np.concatenate([tri_a, tri_b], 0))
            base += m * 4
        if not V:
            raise RuntimeError(f'{self.name}: nothing left of the tree at {self.res} m voxels')
        cols = np.round(np.concatenate(C, 0) * 255.0) / 255.0
        return np.concatenate(V, 0), cols.astype(np.float32), np.concatenate(T, 0)


# ------------------------------------------------------------------------------------------------ a tree = a list of operations
class Model:
    def __init__(self, species, v):
        self.species, self.v = species, v
        self.S = {name: i for i, name in enumerate(SLOTS[species])}
        self.seed = 1000 + 97 * SPECIES.index(species) + 31 * v
        self.rng = np.random.default_rng(self.seed)
        self.ops = []
        self.info = {}
        self.ns = 0                      # noise seed counter

    def nseed(self):
        self.ns += 1
        return self.seed * 7 + self.ns * 13

    def fill(self, shape, slot, tex='NONE', jit=0.08, f=1.0, glow=0.0, levels=None):
        self.ops.append(('fill', shape, dict(slot=self.S[slot], tex=tex, jit=jit, f=f, glow=glow), levels))

    def carve(self, shape, levels=None):
        self.ops.append(('carve', shape, {}, levels))

    def paint(self, shape, slot=None, mul=None, glow=None, only=None, levels=None):
        self.ops.append(('paint', shape, dict(slot=None if slot is None else self.S[slot], mul=mul, glow=glow,
                                              only=None if only is None else [self.S[s] for s in only]), levels))

    def branch(self, p0, d, L, r0, r1, slot, segs=3, bend=(0, 0, 0), wob=0.0, jit=0.08, tex='WOOD', levels=None):
        """A limb as a chain of capsules that bends towards `bend` (added to the direction over its length). -> end, direction, points"""
        p = np.asarray(p0, float)
        d = _n(d)
        bend = np.asarray(bend, float)
        pts = [p.copy()]
        for i in range(segs):
            d = _n(d + bend / segs + (self.rng.normal(0, wob, 3) if wob else 0))
            q = p + d * L / segs
            self.fill(Cap(p, q, r0 + (r1 - r0) * i / segs, r0 + (r1 - r0) * (i + 1) / segs), slot, tex, jit, levels=levels)
            p = q
            pts.append(p.copy())
        return p, d, pts

    def build(self, level):
        g = Grid(f'{self.species}_v{self.v}', LEVELS[level], self.seed + {'hi': 1, 'mid': 2, 'far': 3}[level] * 101, ALIGN[level])
        for kind, shape, kw, levels in self.ops:
            if levels is None or level in levels:
                g.apply((kind, shape, kw))
        g.lost = g.prune()
        g.sealed = g.seal()
        FINISH[self.species](self, g)
        np.clip(g.f, 0.55, 1.45, out=g.f)
        return g


# ------------------------------------------------------------------------------------------------ colouring helpers
def foliage(M, g, base, var=None, hil=None, dark=None, seed=0, scale=0.55, var_t=0.56, hil_p=0.45, dark_cover=0.75, ao=0.22, grad=0.16):
    S = M.S
    m = g.occ & (g.slot == S[base])
    if not m.any():
        return m
    nz = g.noise(scale, seed)
    cov = g.cover_above(1.6)
    if var:
        g.slot[m & (nz > var_t)] = S[var]
    if dark:
        g.slot[m & (cov > dark_cover)] = S[dark]
    if hil:
        top = g.open_above()
        g.slot[m & top & (g.rng.random(g.n) < hil_p)] = S[hil]
    y = g.P[1]
    ys = y[m]
    y0, y1 = float(ys.min()), float(ys.max()) + 1e-3
    g.f[m] *= (1 - ao * cov[m]) * (1 - grad * 0.5 + grad * (y[m] - y0) / (y1 - y0)) * (1 + (g.noise(1.7, seed + 5)[m] - 0.5) * 0.16)
    return m


def bark(M, g, base, dark=None, light=None, seed=0, scale=1.2, stretch=(1, 1, 1), dark_t=0.62, light_t=0.36, tex_amt=0.08, base_dark=0.85):
    S = M.S
    m = g.occ & (g.tex == TEX['WOOD'])
    nz = g.noise(scale, seed, stretch)
    if dark:
        g.slot[m & (g.slot == S[base]) & (nz > dark_t)] = S[dark]
    if light:
        g.slot[m & (g.slot == S[base]) & (nz < light_t)] = S[light]
    g.f[m] *= 1 + (g.noise(3.1, seed + 3, stretch)[m] - 0.5) * 2 * tex_amt
    low = m & (g.P[1] < 0.45)
    g.f[low] *= base_dark + (1 - base_dark) * np.clip(g.P[1][low] / 0.45, 0, 1)
    return m


# ================================================================================================ species
def gum(v):
    """Ghost gum: slender pale mottled trunk, a few upswept limbs, sparse drooping blue-green leaf clusters in loose layers."""
    M = Model('gum', v)
    r = M.rng
    lean_az = [0.5, 3.7][v]
    lean = [0.07, 0.13][v]
    hs = [5.4, 4.3][v]
    top = np.array([math.cos(lean_az) * lean * hs, hs, math.sin(lean_az) * lean * hs])
    mid = top * 0.5 + np.array([r.normal(0, 0.15), 0, r.normal(0, 0.15)])
    M.fill(Cap((0, GROUND, 0), mid, 0.42, 0.36), 'bark', 'WOOD')
    M.fill(Cap(mid, top, 0.36, 0.3), 'bark', 'WOOD')
    M.fill(Ell((0, 0.15, 0), (0.62, 0.42, 0.62)), 'bark', 'WOOD')
    M.info.update(trunk_r=0.42, trunk_h=hs)
    tips = []
    if v == 0:
        limbs = [(lean_az + 0.2, 66, 5.0), (lean_az + 2.3, 60, 4.6), (lean_az + 4.3, 70, 5.4)]
        starts = [top, top, top]
    else:
        limbs = [(lean_az + 0.3, 74, 6.2), (lean_az + 2.9, 56, 5.0), (lean_az + 1.6, 26, 3.4)]
        starts = [top, top, top * 0.68]
    for (az, el, L), s in zip(limbs, starts):
        az += r.normal(0, 0.15)
        end, d, pts = M.branch(s, dirv(az, math.radians(el)), L, 0.27, 0.15, 'bark', segs=3, bend=(0, 0.25, 0), wob=0.06)
        subs = [(end, az + r.uniform(-1.3, -0.5)), (end, az + r.uniform(0.5, 1.3)), (pts[1] * 0.5 + pts[2] * 0.5, az + r.uniform(-0.4, 0.4))]
        if L > 4.8:
            subs.append((end, az + r.uniform(-0.3, 0.3)))
        for p, a in subs:
            e2, d2, _ = M.branch(p, dirv(a, math.radians(r.uniform(25, 50))), r.uniform(1.9, 2.8), 0.14, 0.07, 'twig', segs=3, bend=(0, -0.55, 0), wob=0.08)
            tips.append((e2, a))
    for t, a in tips:
        M.fill(Ell(t + np.array([0, -0.3, 0]), (r.uniform(0.95, 1.3), r.uniform(0.45, 0.62), r.uniform(0.95, 1.3)), amp=0.22, scale=1.3, seed=M.nseed()), 'leaf_a', 'LEAF', 0.1)
        for k in range(2):                                        # drooping sub-clusters hanging lower and further out
            o = hdir(a + r.uniform(-1.2, 1.2)) * r.uniform(0.6, 1.0) + np.array([0, -r.uniform(0.55, 0.95), 0])
            M.fill(Ell(t + o, (0.55, r.uniform(0.55, 0.75), 0.55), amp=0.14, scale=1.6, seed=M.nseed()), 'leaf_a', 'LEAF', 0.1)
    return M


def finish_gum(M, g):
    bark(M, g, 'bark', 'bark_dark', 'bark_light', seed=11, scale=1.5, dark_t=0.63, light_t=0.38, tex_amt=0.06)
    foliage(M, g, 'leaf_a', 'leaf_b', 'leaf_c', 'leaf_dark', seed=12)


def fig(v):
    """Moreton Bay fig: huge grey buttressed trunk, thick spreading limbs, a dense dark-green dome with a scalloped edge."""
    M = Model('fig', v)
    r = M.rng
    cx, cz = [(0.25, -0.2), (-0.35, 0.3)][v]
    M.fill(Union([Cap((0, GROUND, 0), (0.1, 1.6, 0.05), 1.05, 0.9), Cap((0.1, 1.6, 0.05), (0.15, 3.4, 0.0), 0.9, 0.75)]), 'bark', 'WOOD')
    nb = [6, 7][v]
    a0 = r.uniform(0, 6.28)
    for i in range(nb):
        az = a0 + i * 2 * math.pi / nb + r.normal(0, 0.25)
        d, th = hdir(az), hdir(az + math.pi / 2)
        L, h = r.uniform(2.0, 2.6), r.uniform(1.6, 2.4)
        a, b = d * 0.6 + np.array([0, h, 0]), d * L + np.array([0, 0.0, 0])
        M.fill(FlatCap(a, b, 0.6, 0.16, th, 0.42), 'root', 'WOOD')
        if r.random() < 0.6:
            c = b + d * r.uniform(0.6, 1.0) + th * r.normal(0, 0.4)
            M.fill(Cap(b, c + np.array([0, -0.05, 0]), 0.15, 0.1), 'root', 'WOOD', levels=('hi', 'mid'))
    M.info.update(trunk_r=1.0, trunk_h=3.2)
    Cy = [6.7, 6.3][v]
    Rx, Ry, Rz = [(4.1, 2.8, 4.1), (4.5, 2.6, 3.8)][v]
    rot = [0.0, 0.55][v]
    Rm = frame(hdir(rot))
    nl = [5, 6][v]
    for i in range(nl):
        az = a0 + 0.4 + i * 2 * math.pi / nl + r.normal(0, 0.2)
        s = np.array([0.1, r.uniform(2.6, 3.4), 0])
        e = np.array([cx, 0, cz]) + hdir(az) * r.uniform(2.3, 3.3) + np.array([0, r.uniform(5.0, 5.8), 0])
        m = (s + e) / 2 + np.array([0, 0.5, 0])
        M.fill(Cap(s, m, 0.62, 0.45), 'bark', 'WOOD')
        M.fill(Cap(m, e, 0.45, 0.3), 'bark', 'WOOD')
    parts = [Ell((cx, Cy, cz), (Rx, Ry, Rz), R=Rm)]
    nlobe = 10
    for i in range(nlobe):
        a = i * 2 * math.pi / nlobe + r.normal(0, 0.15)
        k = r.uniform(0.8, 0.9)
        off = Rm[0] * math.cos(a) * Rx * k + Rm[2] * math.sin(a) * Rz * k
        parts.append(Ell(np.array([cx, Cy - 0.7 + r.normal(0, 0.3), cz]) + off, [r.uniform(1.3, 1.6)] * 3))
    for i in range(5):
        a = r.uniform(0, 6.28)
        parts.append(Ell(np.array([cx, Cy + Ry * 0.55, cz]) + hdir(a) * Rx * 0.42, [r.uniform(1.4, 1.8)] * 3))
    canopy = Clip(Noisy(Union(parts), 0.22, 0.9, M.nseed()), (0, -1, 0), -(Cy - Ry * 0.62))
    M.fill(canopy, 'leaf_a', 'LEAF', 0.1)
    return M


def finish_fig(M, g):
    bark(M, g, 'bark', 'bark_dark', 'bark_light', seed=21, scale=0.9, stretch=(1, 0.35, 1), dark_t=0.6, light_t=0.38, tex_amt=0.1)
    leaf = foliage(M, g, 'leaf_a', 'leaf_b', 'leaf_c', 'leaf_dark', seed=22)
    S = M.S
    surf = g.open_above() | (g.cover_above(0.6) < 0.5)
    fr = leaf & surf & (g.rng.random(g.n) < 0.012)
    g.slot[fr] = S['fruit']
    g.glow[fr] = 0.3


def hoop(v):
    """Hoop pine: tall straight trunk with hoop-banded bark and horizontal tiers of dark foliage, shorter towards a pointed crown."""
    M = Model('hoop', v)
    r = M.rng
    H = [14.4, 12.9][v]
    bend = [0.0, 0.5][v]
    baz = 2.2

    def axis(y):
        return np.array([math.cos(baz) * bend * math.sin(y / H * 2.4), y, math.sin(baz) * bend * math.sin(y / H * 2.4)])

    def rad(y):
        return 0.36 * (1 - y / H) + 0.07

    ys = np.linspace(GROUND, H - 0.2, 9)
    for y0, y1 in zip(ys[:-1], ys[1:]):
        M.fill(Cap(axis(y0), axis(y1), rad(y0), rad(y1)), 'bark', 'WOOD')
    M.fill(Ell((0, 0.12, 0), (0.55, 0.35, 0.55)), 'bark', 'WOOD')
    M.info.update(trunk_r=0.43, trunk_h=H - 1.5)
    y = [3.6, 3.0][v]
    i = 0
    y0 = y
    while y < H - 1.3:
        t = (y - y0) / (H - y0)
        L = 0.5 + 2.4 * (1 - t) ** 1.1
        na = 5 if t < 0.55 else 4
        rot = i * 2.4 + r.normal(0, 0.2)
        for k in range(na):
            if v == 1 and t < 0.7 and r.random() < 0.13:
                continue
            az = rot + k * 2 * math.pi / na + r.normal(0, 0.15)
            Lk = L * r.uniform(0.85, 1.1) * (1.2 if v == 1 and math.cos(az - 0.6) > 0.4 else 1.0)
            c = axis(y)
            d = hdir(az)
            tip = c + d * Lk + np.array([0, 0.1 + 0.08 * Lk, 0])
            M.fill(Cap(c, tip, 0.1, 0.06), 'branch', 'WOOD')
            M.fill(Ell(c + d * Lk * 0.58 + np.array([0, 0.08, 0]), (Lk * 0.45 + 0.15, 0.24, 0.42), R=frame(d)), 'leaf_a', 'LEAF', 0.1)
            M.fill(Ell(tip + np.array([0, 0.1, 0]), (0.36, 0.3, 0.36)), 'leaf_a', 'LEAF', 0.1)
        y += 1.5 - 0.45 * t
        i += 1
    top = axis(H - 0.2)
    M.fill(Cap(axis(H - 1.6), top + np.array([0, 0.3, 0]), 0.08, 0.06), 'branch', 'WOOD')
    M.fill(Ell(axis(H - 0.6), (0.32, 0.75, 0.32)), 'leaf_a', 'LEAF', 0.1)
    return M


def finish_hoop(M, g):
    S = M.S
    m = bark(M, g, 'bark', 'bark_dark', 'bark_light', seed=31, scale=1.0, stretch=(2.5, 0.25, 2.5), dark_t=0.64, light_t=0.34, tex_amt=0.07)
    hoops = m & (g.slot == S['bark']) & (np.mod(g.P[1], 0.9) < 0.3) & (g.P[1] > 0.3)       # the "hoops": horizontal bark rings
    g.f[hoops] *= 0.86
    foliage(M, g, 'leaf_a', 'leaf_b', 'leaf_c', 'leaf_dark', seed=32, scale=0.8, hil_p=0.5, dark_cover=0.85)


def palm(v):
    """Cabbage palm: slender ringed trunk, a crown of long arching fronds, a few dead hanging fronds, a fruit cluster."""
    M = Model('palm', v)
    r = M.rng
    H = [9.4, 8.2][v]
    B = np.array([0.0, GROUND, 0.0])
    C = [np.array([0.05, H * 0.5, 0.05]), np.array([-0.2, H * 0.4, 0.15])][v]
    T = [np.array([0.55, H, 0.25]), np.array([-1.7, H, 1.0])][v]
    bez = lambda t: (1 - t) ** 2 * B + 2 * (1 - t) * t * C + t * t * T
    ts = np.linspace(0, 1, 11)
    for t0, t1 in zip(ts[:-1], ts[1:]):
        M.fill(Cap(bez(t0), bez(t1), 0.27 - 0.06 * t0, 0.27 - 0.06 * t1), 'bark', 'WOOD', 0.06)
    M.fill(Ell((0, 0.2, 0), (0.42, 0.42, 0.42)), 'bark', 'WOOD')
    M.info.update(trunk_r=0.3, trunk_h=H - 0.5)
    M.fill(Ell(T + np.array([0, 0.3, 0]), (0.4, 0.75, 0.4)), 'crown', 'NONE', 0.06)
    O = T + np.array([0, 0.75, 0])
    nf = [13, 11][v]
    for i in range(nf):
        az = i * 2.39996 + r.normal(0, 0.12)
        e0 = math.radians(58 - 80 * i / (nf - 1) + r.normal(0, 6))
        L = r.uniform(3.6, 4.3)
        droop = 0.45 + 0.25 * r.random()
        _frond(M, O, az, e0, L, droop, 'frond_a', 0.8)
    for i in range(nf, nf + [2, 3][v]):
        az = i * 2.39996 + r.normal(0, 0.3)
        _frond(M, T + np.array([0, 0.3, 0]), az, math.radians(r.uniform(-75, -62)), r.uniform(2.4, 3.0), 0.05, 'frond_dry', 0.45)
    fd = hdir(r.uniform(0, 6.28))
    fc = T + fd * 0.5 + np.array([0, -0.2, 0])
    M.fill(Cap(T + fd * 0.2 + np.array([0, 0.2, 0]), fc, 0.06), 'crown', 'NONE', levels=('hi', 'mid'))
    for k in range(7):
        M.fill(Ell(fc + np.array([r.normal(0, 0.18), -r.uniform(0.05, 0.4), r.normal(0, 0.18)]), (0.15, 0.15, 0.15), k=0.5), 'fruit', 'NONE', 0.06, glow=0.3, levels=('hi', 'mid'))
    M.fill(Ell(fc + np.array([0, -0.2, 0]), (0.3, 0.3, 0.3), k=0.5), 'fruit', 'NONE', 0.06, glow=0.3, levels=('far',))
    return M


def _frond(M, O, az, e0, L, droop, slot, wmax):
    h = hdir(az)
    pts = [O + h * (L * t * math.cos(e0)) + UP * (L * (t * math.sin(e0) - droop * t * t)) for t in np.linspace(0, 1, 9)]
    for j, (a, b) in enumerate(zip(pts[:-1], pts[1:])):
        M.fill(Cap(a, b, 0.07, 0.05), slot, 'LEAF', 0.08)
        if j == 0:
            continue
        t = (j + 0.5) / 8
        w = wmax * math.sin(math.pi * min(1.0, t * 1.1)) ** 0.7 * (1 - 0.3 * t) + 0.1
        seg = np.linalg.norm(b - a)
        M.fill(Ell((a + b) / 2, (seg * 0.62, 0.08, w), R=frame(b - a)), slot, 'LEAF', 0.1)


def finish_palm(M, g):
    S = M.S
    m = bark(M, g, 'bark', 'bark_dark', 'bark_light', seed=41, scale=1.4, stretch=(2, 0.6, 2), dark_t=0.66, light_t=0.3, tex_amt=0.05)
    rings = m & (g.slot != S['crown']) & (np.mod(g.P[1], 0.5) < 0.2) & (g.P[1] > 0.4)
    g.slot[rings & (g.slot == S['bark'])] = S['bark_dark']
    fr = g.occ & (g.slot == S['frond_a'])
    nz = g.noise(0.9, 42)
    g.slot[fr & (nz > 0.57)] = S['frond_b']
    top = g.open_above()
    g.slot[fr & top & (g.rng.random(g.n) < 0.4)] = S['frond_c']
    y = g.P[1]
    leaf = g.occ & (g.tex == TEX['LEAF'])
    g.f[leaf] *= 0.92 + 0.12 * np.clip((y[leaf] - 6) / 4, 0, 1)


def jacaranda(v):
    """Jacaranda: a forked dark trunk, wide spreading limbs, an airy umbrella of lilac blossom over a few green leaves."""
    M = Model('jacaranda', v)
    r = M.rng
    fh = [2.3, 1.7][v]
    ft = np.array([0.15, fh, 0.05])
    M.fill(Cap((0, GROUND, 0), ft, 0.42, 0.33), 'bark', 'WOOD')
    M.fill(Ell((0, 0.12, 0), (0.6, 0.35, 0.6)), 'bark', 'WOOD')
    M.info.update(trunk_r=0.42, trunk_h=fh)
    a0 = r.uniform(0, 6.28)
    limbs = [(a0, 52, 3.1), (a0 + math.pi + 0.3, 48, 2.9)] if v == 0 else [(a0, 46, 2.7), (a0 + 2.0, 56, 2.9), (a0 + 4.1, 42, 2.5)]
    tips = []
    for az, el, L in limbs:
        end, d, pts = M.branch(ft, dirv(az, math.radians(el)), L, 0.3, 0.19, 'bark', segs=3, bend=(0, 0.2, 0), wob=0.08)
        for k in range(3 if v == 0 else 2):
            a = az + (k - (1 if v == 0 else 0.5)) * 0.8 + r.normal(0, 0.15)
            e2, d2, _ = M.branch(end, dirv(a, math.radians(r.uniform(28, 50))), r.uniform(1.8, 2.6), 0.17, 0.08, 'bark', segs=3, bend=(0, 0.35, 0), wob=0.1)
            tips.append(e2)
        mp = pts[2]
        e3, _, _ = M.branch(mp, dirv(az + r.choice([-1, 1]) * 1.2, math.radians(30)), 1.6, 0.14, 0.08, 'bark', segs=2, bend=(0, 0.3, 0), wob=0.1)
        tips.append(e3)
    for t in tips:
        M.fill(Ell(t + np.array([0, 0.35, 0]), (r.uniform(1.3, 1.6), r.uniform(0.8, 0.95), r.uniform(1.3, 1.6)), amp=0.3, scale=1.0, seed=M.nseed()), 'bloom_a', 'LEAF', 0.1)
    c = np.mean(tips, 0)
    M.fill(Ell(np.array([c[0], max(t[1] for t in tips) + 0.6, c[2]]), (1.6, 0.8, 1.6), amp=0.3, scale=1.0, seed=M.nseed()), 'bloom_a', 'LEAF', 0.1)
    return M


def finish_jacaranda(M, g):
    S = M.S
    bark(M, g, 'bark', 'bark_dark', 'bark_light', seed=51, scale=1.6, dark_t=0.6, light_t=0.36, tex_amt=0.08)
    m = g.occ & (g.slot == S['bloom_a'])
    cov = g.cover_above(1.2)
    nz = g.noise(1.1, 52)
    g.slot[m & (cov > 0.45) & (nz > 0.42)] = S['leaf']                       # green leaves show underneath the blossom
    g.slot[m & (cov > 0.45) & (nz > 0.6)] = S['leaf_b']
    bl = g.occ & (g.slot == S['bloom_a'])
    g.slot[bl & (g.noise(0.7, 53) > 0.56)] = S['bloom_b']
    top = g.open_above()
    g.slot[bl & top & (g.rng.random(g.n) < 0.45)] = S['bloom_c']
    bl = g.occ & np.isin(g.slot, [S['bloom_a'], S['bloom_b'], S['bloom_c']])
    glow = bl & (g.rng.random(g.n) < 0.25)
    g.glow[glow] = 0.29
    leaf = g.occ & (g.tex == TEX['LEAF'])
    g.f[leaf] *= 1 - 0.2 * cov[leaf]


def paperbark(v):
    """Paperbark (melaleuca): pale peeling multi-stemmed trunk, weeping narrow-leaved canopy, a few red bottlebrush spikes."""
    M = Model('paperbark', v)
    r = M.rng
    ns = [3, 4][v]
    a0 = r.uniform(0, 6.28)
    M.fill(Ell((0, 0.2, 0), (0.6, 0.45, 0.6)), 'bark', 'WOOD')
    M.info.update(trunk_r=0.5, trunk_h=2.8)
    clusters = []
    for i in range(ns):
        az = a0 + i * 2 * math.pi / ns + r.normal(0, 0.3)
        tilt = math.radians(r.uniform(6, 15) + (6 if v == 1 else 0))
        base = hdir(az) * 0.15 + np.array([0, GROUND, 0])
        L = r.uniform(6.0, 7.2) * (0.88 if v == 1 else 1)
        end, d, pts = M.branch(base, dirv(az, math.pi / 2 - tilt), L, 0.25, 0.12, 'bark', segs=4, bend=(0, 0.15, 0), wob=0.12)
        clusters.append(('crown', end))
        for k in range(2):
            a = az + (k - 0.5) * 1.6 + r.normal(0, 0.3)
            st = pts[3] if k == 0 else pts[2]
            e2, _, _ = M.branch(st, dirv(a, math.radians(r.uniform(15, 35))), r.uniform(1.6, 2.3), 0.1, 0.06, 'bark', segs=3, bend=(0, -0.7, 0), wob=0.1)
            clusters.append(('weep', e2, a))
    brush_pts = []
    for c in clusters:
        if c[0] == 'crown':
            p = c[1]
            M.fill(Ell(p + np.array([0, 0.35, 0]), (r.uniform(1.2, 1.45), 0.75, r.uniform(1.2, 1.45)), amp=0.25, scale=1.2, seed=M.nseed()), 'leaf_a', 'LEAF', 0.1)
            brush_pts.append(p + np.array([0, 1.0, 0]) + hdir(r.uniform(0, 6.28)) * 0.7)
        else:
            _, p, a = c
            M.fill(Ell(p + np.array([0, -0.1, 0]), (0.95, 0.6, 0.95), amp=0.2, scale=1.3, seed=M.nseed()), 'leaf_a', 'LEAF', 0.1)
            for k in range(2):                                    # weeping curtains
                o = hdir(a + (k - 0.5) * 1.4) * 0.55 + np.array([0, -r.uniform(0.6, 0.9), 0])
                M.fill(Ell(p + o, (0.5, r.uniform(0.7, 0.95), 0.5), amp=0.12, scale=1.6, seed=M.nseed()), 'leaf_a', 'LEAF', 0.1)
            brush_pts.append(p + hdir(a) * 1.0 + np.array([0, 0.1, 0]))
    for p in brush_pts[:6]:
        M.fill(Cap(p, p + np.array([0, 0.3, 0]), 0.08, k=0.5), 'brush', 'NONE', 0.08, glow=0.15, levels=('hi', 'mid'))
    return M


def finish_paperbark(M, g):
    S = M.S
    m = bark(M, g, 'bark', 'bark_dark', 'bark_peel', seed=61, scale=1.3, stretch=(2.0, 0.45, 2.0), dark_t=0.6, light_t=0.33, tex_amt=0.08)
    foliage(M, g, 'leaf_a', 'leaf_b', 'leaf_c', 'leaf_dark', seed=62, scale=0.7)


def cypress(v):
    """Monterey cypress: a twisted, leaning, gnarled trunk and a flat, wind-combed canopy swept to one side."""
    M = Model('cypress', v)
    r = M.rng
    waz = [0.0, 3.9][v]
    W = hdir(waz)
    Sd = hdir(waz + math.pi / 2)
    M.fill(Ell((0, 0.15, 0), (0.85, 0.45, 0.85)), 'bark', 'WOOD')
    for k in range(3):
        a = waz + 2.1 * k + r.normal(0, 0.3)
        d = hdir(a)
        M.fill(FlatCap(d * 0.3 + np.array([0, 0.7, 0]), d * 1.3 + np.array([0, -0.02, 0]), 0.35, 0.12, hdir(a + math.pi / 2), 0.5), 'bark', 'WOOD', levels=('hi', 'mid'))
    p1, d1, _ = M.branch((0, GROUND, 0), UP + W * 0.12, 3.3, 0.55, 0.42, 'bark', segs=3, bend=W * 0.45, wob=0.07)
    M.fill(Ell(p1, (0.55, 0.45, 0.55)), 'bark', 'WOOD')
    M.info.update(trunk_r=0.55, trunk_h=3.0)
    p2, d2, pts2 = M.branch(p1, W * 0.6 + UP * 0.8, 3.0, 0.42, 0.3, 'bark', segs=3, bend=W * 0.25 + UP * 0.1, wob=0.1)
    tips = []
    if v == 0:
        shelves = [(p2 + W * 0.8 + UP * 1.0, (3.2, 1.05, 2.4)), (p2 + W * 2.7 + UP * 0.1, (1.8, 0.8, 1.6)), (p2 - W * 1.2 + UP * 0.8, (1.1, 0.75, 1.1))]
        ytop = 8.7
        limbs = [(p1 + UP * 0.6, W * 0.9 + Sd * 0.5 + UP * 0.3, 3.0), (pts2[1], W * 0.8 - Sd * 0.6 + UP * 0.2, 2.8)]
    else:
        p3, _, _ = M.branch(p1, UP + W * 0.15 - Sd * 0.2, 3.6, 0.36, 0.24, 'bark', segs=3, bend=W * 0.2, wob=0.12)
        shelves = [(p3 + W * 1.1 + UP * 0.6, (2.6, 0.9, 2.0)), (W * 3.0 + Sd * 0.3 + UP * 5.0, (2.3, 0.75, 1.7)), (p2 + W * 0.6 + UP * 0.2, (1.6, 0.8, 1.5))]
        ytop = 9.3
        limbs = [(p1 + UP * 0.4, W * 1.0 + Sd * 0.25 + UP * 0.15, 3.4), (pts2[1], W * 0.7 + Sd * 0.6 + UP * 0.3, 2.4)]
    for s, d, L in limbs:
        e, _, _ = M.branch(s, d, L, 0.24, 0.1, 'bark', segs=3, wob=0.14)
        tips.append(e)
    dead_s = p1 + UP * 0.9
    M.branch(dead_s, -W + UP * 0.5 + Sd * 0.2, 2.0, 0.13, 0.06, 'deadwood', segs=3, bend=UP * 0.4, wob=0.2)
    R = frame(W)
    parts = [Ell(c, rr, R=R) for c, rr in shelves]
    for t in tips:
        parts.append(Ell(t + UP * 0.35, (1.4, 0.55, 1.1), R=R))
    canopy = Clip(Noisy(Union(parts), 0.25, 0.9, M.nseed()), UP - W * 0.16, ytop)
    M.fill(canopy, 'leaf_a', 'LEAF', 0.1)
    M.info['wind'] = waz
    return M


def finish_cypress(M, g):
    S = M.S
    bark(M, g, 'bark', 'bark_dark', 'bark_light', seed=71, scale=1.1, stretch=(1.5, 0.5, 1.5), dark_t=0.6, light_t=0.35, tex_amt=0.1)
    W = hdir(M.info['wind'])
    foliage(M, g, 'leaf_a', 'leaf_b', 'leaf_c', 'leaf_dark', seed=72, scale=0.6)


BUILDERS = dict(gum=gum, fig=fig, hoop=hoop, palm=palm, jacaranda=jacaranda, paperbark=paperbark, cypress=cypress)
FINISH = dict(gum=finish_gum, fig=finish_fig, hoop=finish_hoop, palm=finish_palm, jacaranda=finish_jacaranda, paperbark=finish_paperbark, cypress=finish_cypress)


# ================================================================================================ build, export, metadata
def build_all(species, levels):
    """-> {level: {name: dict(V, C, T, quads, voxels, grid stats)}}, {species: canopy/trunk info}"""
    out = {lv: {} for lv in levels}
    info = {}
    for sp in species:
        for v in range(2):
            M = BUILDERS[sp](v)
            info.setdefault(sp, []).append(M.info)
            for lv in levels:
                t0 = time.time()
                g = M.build(lv)
                V, C, T = g.mesh_arrays()
                o = np.pad(g.occ, 1)
                buried = o[2:, 1:-1, 1:-1] & o[:-2, 1:-1, 1:-1] & o[1:-1, 2:, 1:-1] & o[1:-1, :-2, 1:-1] & o[1:-1, 1:-1, 2:] & o[1:-1, 1:-1, :-2]
                leaf = g.occ & (g.tex == TEX['LEAF']) & ~buried                 # the foliage one sees: the outer shell
                rec = dict(V=V, C=C, T=T, quads=len(T) // 2, voxels=int(g.occ.sum()), lost=g.lost, sealed=g.sealed,
                           leafP=np.stack([g.P[i][leaf] for i in range(3)], 1) if lv == 'hi' else None,
                           top=float(V[:, 1].max()), rad=float(np.sqrt(V[:, 0] ** 2 + V[:, 2] ** 2).max()), ymin=float(V[:, 1].min()))
                out[lv][f'{sp}_v{v}'] = rec
                flag = '' if rec['quads'] <= BUDGET[lv] else '  OVER BUDGET'
                print(f'  {sp}_v{v:<2} {lv:4} quads {rec["quads"]:5d} voxels {rec["voxels"]:6d} lost {g.lost:4d} sealed {g.sealed:4d} '
                      f'top {rec["top"]:5.2f} rad {rec["rad"]:4.2f} ({time.time() - t0:.1f}s){flag}', flush=True)
    return out, info


def export_level(recs, level, outdir, blend_dir):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    coll = bpy.context.scene.collection
    for name, rec in recs.items():
        me = _mesh_from_arrays(name, rec['V'], rec['C'], rec['T'])
        ob = bpy.data.objects.new(name, me)
        coll.objects.link(ob)
    os.makedirs(outdir, exist_ok=True)
    path = os.path.join(outdir, f'trees.{level}.glb')
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', export_yup=True, export_apply=False,
        export_vertex_color='ACTIVE', export_materials='NONE', export_texcoords=False, export_normals=True,
        export_animations=False, export_extras=False, export_cameras=False, export_lights=False, export_skins=False,
    )
    if blend_dir:
        os.makedirs(blend_dir, exist_ok=True)
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(blend_dir, f'trees.{level}.blend'))
    return path


def crown(P):
    """The foliage of one tree (centres of its visible leaf voxels) as a spheroid for the game's leaf drag: centre, horizontal radius r, vertical
    radius ry. Sized to hold nine tenths of the foliage, and kept off the ground so it never drags a ball rolling past."""
    lo, hi = np.percentile(P[:, 1], [5, 97])
    cx, cy, cz = float(np.median(P[:, 0])), float(lo + hi) / 2, float(np.median(P[:, 2]))
    r, ry = float(np.percentile(np.hypot(P[:, 0] - cx, P[:, 2] - cz), 90)), max(float(hi - lo) / 2, 0.5)
    s = float(np.percentile(np.sqrt(((P[:, 0] - cx) ** 2 + (P[:, 2] - cz) ** 2) / r ** 2 + ((P[:, 1] - cy) / ry) ** 2), 90))
    r, ry = r * s, min(ry * s, cy - 0.8)
    return {'x': round(cx, 2) + 0.0, 'y': round(cy, 2), 'z': round(cz, 2) + 0.0, 'r': round(r, 2), 'ry': round(ry, 2)}


def metadata(data, info):
    sp_meta = {}
    for sp in SPECIES:
        if f'{sp}_v0' not in data['hi']:
            continue
        thick = max(info[sp], key=lambda i: i['trunk_r'])
        sp_meta[sp] = {
            'label': LABELS[sp], 'variants': 2,
            'height': round(data['hi'][f'{sp}_v0']['top'], 2),
            'trunk': {'r': round(thick['trunk_r'], 2), 'h': round(thick['trunk_h'], 2)},
            'crowns': [crown(data['hi'][f'{sp}_v{v}']['leafP']) for v in range(2)],
            'palettes': PALETTES[sp],
            'stats': {lv: {'quads': data[lv][f'{sp}_v0']['quads'], 'voxels': data[lv][f'{sp}_v0']['voxels']} for lv in LEVELS},
        }
    grid = lambda lv, r: [round(-ALIGN[lv] * r, 4) + 0.0, GROUND, round(-ALIGN[lv] * r, 4) + 0.0]          # a lattice point: voxel faces are at origin + n * res
    return {'version': 1, 'levels': {lv: {'res': r, 'origin': grid(lv, r)} for lv, r in LEVELS.items()}, 'slots': {sp: SLOTS[sp] for sp in sp_meta}, 'species': sp_meta}


# ================================================================================================ preview renders (review only)
def _hex(h):
    return np.array([int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16)], np.float32) / 255.0


def _real_colours(sp, C, palette):
    pal = np.array([_hex(PALETTES[sp][palette][s]) for s in SLOTS[sp]], np.float32)
    slot = np.round(C[:, 0] * 255).astype(int)
    f = (0.5 + C[:, 2:3]) * C[:, 1:2]
    glow = (np.round(C[:, 3] * 255).astype(int) >> 5) / 7.0
    srgb = np.clip(pal[slot] * f, 0, 1)
    lin = srgb ** 2.2 * (1 + 1.7 * glow[:, None])
    return np.concatenate([np.clip(lin, 0, 1), np.ones((len(C), 1), np.float32)], 1)


def _plane(name, size, colour, loc):
    h = size / 2
    V = np.array([[-h, 0, -h], [h, 0, -h], [h, 0, h], [-h, 0, h]], np.float32)
    T = np.array([[0, 2, 1], [0, 3, 2]])
    C = np.tile(np.append(_hex(colour) ** 2.2, 1.0), (4, 1)).astype(np.float32)
    ob = bpy.data.objects.new(name, _mesh_from_arrays(name, V, C, T))
    ob.location = loc
    bpy.context.scene.collection.objects.link(ob)
    return ob


def _box(name, lo, hi, colour, loc):
    x0, y0, z0 = lo
    x1, y1, z1 = hi
    V = np.array([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], np.float32)
    T = np.array([[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [3, 7, 6], [3, 6, 2], [0, 4, 7], [0, 7, 3], [1, 2, 6], [1, 6, 5]])
    shade = np.array([0.6, 0.6, 0.6, 0.6, 0.9, 0.9, 0.9, 0.9])[:, None]
    C = np.concatenate([np.tile(_hex(colour) ** 2.2, (8, 1)) * shade, np.ones((8, 1))], 1).astype(np.float32)
    ob = bpy.data.objects.new(name, _mesh_from_arrays(name, V, C, T))
    ob.location = loc
    bpy.context.scene.collection.objects.link(ob)
    return ob


def _setup_render(w, h):
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'
    sh = sc.display.shading
    sh.light = 'FLAT'
    sh.color_type = 'VERTEX'
    sc.view_settings.view_transform = 'Standard'
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = w, h, 100
    sc.render.film_transparent = False
    sc.render.image_settings.file_format = 'PNG'
    world = bpy.data.worlds.new('sky')
    world.color = tuple(_hex('#c4e2f6') ** 2.2)
    sc.world = world
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.clip_end = 2000
    return sc, cam


def _look(cam, eye, target):
    eye, target = Vector(eye), Vector(target)
    cam.location = eye
    cam.rotation_mode = 'QUATERNION'
    cam.rotation_quaternion = (target - eye).to_track_quat('-Z', 'Y')


def _render(path):
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def _load(path):
    im = bpy.data.images.load(path)
    w, h = im.size
    a = np.empty(w * h * 4, np.float32)
    im.pixels.foreach_get(a)
    bpy.data.images.remove(im)
    return a.reshape(h, w, 4)


def _save_sheet(arr, path):
    h, w, _ = arr.shape
    im = bpy.data.images.new('sheet', w, h, alpha=False)
    im.pixels.foreach_set(arr.astype(np.float32).ravel())
    im.filepath_raw = path
    im.file_format = 'PNG'
    im.save()
    bpy.data.images.remove(im)


def preview(data, outdir, sheets):
    """Contact sheets: columns = species, rows = v0 3/4, v0 side, v1 3/4, v1 side (orthographic, same scale everywhere, 1.9 m box for
    scale); plus a golf-camera view (perspective, trees in a row) per level."""
    os.makedirs(outdir, exist_ok=True)
    tmp = os.path.join(outdir, '_tile.png')
    for level, palette in sheets:
        recs = data[level]
        names = list(recs)
        species = [n[:-3] for n in names if n.endswith('_v0')]
        bpy.ops.wm.read_factory_settings(use_empty=True)
        TW, TH = 300, 340
        sc, cam = _setup_render(TW, TH)
        cam.data.type = 'ORTHO'
        cam.data.ortho_scale = 18.5
        for idx, name in enumerate(names):
            sp = name[:-3]
            ox = idx * 60.0
            ob = bpy.data.objects.new(name, _mesh_from_arrays(name, recs[name]['V'], _real_colours(sp, recs[name]['C'], palette), recs[name]['T']))
            ob.location = (ox, 0, 0)
            sc.collection.objects.link(ob)
            _plane(f'g{idx}', 14, '#5fae48', (ox, 0, 0))
            _box(f'b{idx}', (-0.25, 0, -0.15), (0.25, 1.9, 0.15), '#e04a3a', (ox + 5.2, 1.5, 0))
        rows = 4
        sheet = np.ones((rows * TH, len(species) * TW, 4), np.float32)
        for ci, sp in enumerate(species):
            for v in range(2):
                ox = names.index(f'{sp}_v{v}') * 60.0
                for vi, (az, el) in enumerate(((-50, 24), (-90, 1.5))):
                    a, e = math.radians(az), math.radians(el)
                    tgt = (ox, 0, 7.4 if vi else 6.4)
                    _look(cam, (ox + 80 * math.cos(e) * math.cos(a), 80 * math.cos(e) * math.sin(a), tgt[2] + 80 * math.sin(e)), tgt)
                    _render(tmp)
                    tile = _load(tmp)
                    row = v * 2 + vi
                    y0 = (rows - 1 - row) * TH
                    sheet[y0:y0 + TH, ci * TW:(ci + 1) * TW] = tile
                    sheet[y0:y0 + TH, ci * TW:ci * TW + 1, :3] = 0.3
                    sheet[y0:y0 + 1, ci * TW:(ci + 1) * TW, :3] = 0.3
        _save_sheet(sheet, os.path.join(outdir, f'sheet_{level}_{palette}.png'))
        # golf camera: perspective, 35 mm, all trees in a row on a fairway
        if palette == 'lush':
            bpy.ops.wm.read_factory_settings(use_empty=True)
            sc, cam = _setup_render(1400, 520)
            cam.data.lens = 35
            for idx, name in enumerate(names):
                sp = name[:-3]
                ob = bpy.data.objects.new(name, _mesh_from_arrays(name, recs[name]['V'], _real_colours(sp, recs[name]['C'], palette), recs[name]['T']))
                ob.location = ((idx - (len(names) - 1) / 2) * 13.0, 0, 0)
                sc.collection.objects.link(ob)
            _plane('ground', 2000, '#5fae48', (0, 0, 0))
            dist = {'hi': 45, 'mid': 75, 'far': 130}[level]
            _look(cam, (0, -dist, 9), (0, 0, 5))
            _render(os.path.join(outdir, f'golfcam_{level}.png'))
    if os.path.exists(tmp):
        os.remove(tmp)


# ================================================================================================ verification of the exported files
def verify(outdir):
    import struct
    names_per = {}
    ok = True
    total = 0
    for lv in LEVELS:
        path = os.path.join(outdir, f'trees.{lv}.glb')
        d = open(path, 'rb').read()
        total += len(d)
        L = struct.unpack('<I', d[12:16])[0]
        j = json.loads(d[20:20 + L])
        nodes = [n['name'] for n in j['nodes'] if 'mesh' in n]
        meshes = {j['meshes'][n['mesh']]['name']: n['name'] for n in j['nodes'] if 'mesh' in n}
        attrs = [set(p['attributes']) for m in j['meshes'] for p in m['primitives']]
        extra = [k for k in ('animations', 'skins', 'cameras', 'materials') if j.get(k)]
        names_per[lv] = sorted(nodes)
        q = {}
        bad = []
        for n in j['nodes']:
            if 'mesh' not in n:
                continue
            m = j['meshes'][n['mesh']]
            q[n['name']] = sum(j['accessors'][p['indices']]['count'] // 6 for p in m['primitives'])
            pos = j['accessors'][m['primitives'][0]['attributes']['POSITION']]
            lo, hi = pos['min'], pos['max']
            if hi[1] > 16 or lo[1] < -0.11 or max(abs(lo[0]), abs(hi[0]), abs(lo[2]), abs(hi[2])) > 6.01:
                bad.append(n['name'])
            if 'translation' in n or 'rotation' in n or 'scale' in n:
                bad.append(n['name'] + '(transform)')
        print(f'{lv}: {len(d) / 1e6:.2f} MB, {len(nodes)} meshes, COLOR_0 in all: {all("COLOR_0" in a for a in attrs)}, NORMAL in all: {all("NORMAL" in a for a in attrs)}, '
              f'extra blocks: {extra or "none"}, node==mesh names: {all(k == v for k, v in meshes.items())}, out of bounds: {bad or "none"}')
        print('   quads: ' + ', '.join(f'{k} {v}' for k, v in sorted(q.items())))
        ok &= all('COLOR_0' in a for a in attrs) and not extra and not bad
    same = len({tuple(v) for v in names_per.values()}) == 1
    want = sorted(f'{sp}_v{v}' for sp in SPECIES for v in range(2))
    print(f'identical mesh names across levels: {same}; names as specified: {names_per["hi"] == want}; total {total / 1e6:.2f} MB')
    # re-import into Blender and check the colour attribute survives
    for lv in LEVELS:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=os.path.join(outdir, f'trees.{lv}.glb'))
        obs = [o for o in bpy.data.objects if o.type == 'MESH']
        cols = all(len(o.data.color_attributes) > 0 for o in obs)
        print(f'{lv}: re-imported {len(obs)} meshes, colour attribute on all: {cols} ({obs[0].data.color_attributes[0].name if obs else "-"})')
        ok &= cols and len(obs) == 14
    meta = json.load(open(os.path.join(outdir, 'trees.json')))
    for sp in SPECIES:
        s = meta['species'][sp]
        for pn, pal in s['palettes'].items():
            missing = [x for x in meta['slots'][sp] if x not in pal]
            if missing:
                print(f'palette {sp}/{pn} misses {missing}'); ok = False
        if s['variants'] != 2:
            ok = False
    print('json: species', list(meta['species']), 'levels', meta['levels'])
    print('VERIFY', 'OK' if ok and same else 'FAILED')


# ================================================================================================ main
def _args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    o = {'out': os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public', 'models'), 'blend': None, 'preview': None, 'only': None, 'verify': False, 'levels': list(LEVELS)}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ('--out', '--blend', '--preview'):
            o[a[2:]] = os.path.abspath(argv[i + 1]); i += 2          # (absolute: Blender resolves a relative render path against the drive root)
        elif a == '--only':
            o['only'] = argv[i + 1].split(','); i += 2
        elif a == '--levels':
            o['levels'] = argv[i + 1].split(','); i += 2
        elif a == '--verify':
            o['verify'] = True; i += 1
        else:
            i += 1          # (--subs etc. from build.mjs are ignored)
    return o


if __name__ == '__main__':
    o = _args()
    t0 = time.time()
    species = o['only'] or SPECIES
    levels = o['levels'] if o['only'] else list(LEVELS)
    data, info = build_all(species, levels)
    if o['only'] is None:
        for lv in LEVELS:
            p = export_level(data[lv], lv, o['out'], o['blend'])
            print(f'{lv}: {sum(r["quads"] for r in data[lv].values())} quads, {os.path.getsize(p) / 1e6:.2f} MB -> {p}')
        with open(os.path.join(o['out'], 'trees.json'), 'w') as fh:
            json.dump(metadata(data, info), fh, indent=1)
    if o['preview']:
        sheets = [(lv, 'lush') for lv in levels] + ([('mid', 'dry')] if 'mid' in levels else [])
        preview(data, o['preview'], sheets)
    if o['verify'] and o['only'] is None:
        verify(o['out'])
    print(f'trees done in {time.time() - t0:.1f}s')
