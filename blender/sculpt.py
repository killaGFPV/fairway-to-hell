"""
sculpt: high-resolution voxel sculpting for the characters (numpy, runs inside Blender).

A part is modelled as signed-distance shapes in metres (spheres, capsules, rounded boxes, smooth unions...), sampled on a fine
voxel grid, painted with palette slots, and meshed with baked ambient occlusion in the same vertex format as voxlib.Part, so the
game draws it with the same voxel shader. Changing `res` re-samples the very same shapes at another resolution, which is how the
level-of-detail versions are made (golfer: 1.45 cm voxels up close, coarser further away).
"""
import numpy as np
from voxlib import FACES, CORNERS, TEX

CORNERS_ = CORNERS


# ------------------------------------------------------------------------------------------------ distance functions
def _len(*a):
    return np.sqrt(sum(x * x for x in a))


def sphere(P, c, r):
    return _len(P[0] - c[0], P[1] - c[1], P[2] - c[2]) - r


def ellipsoid(P, c, r):
    k = _len((P[0] - c[0]) / r[0], (P[1] - c[1]) / r[1], (P[2] - c[2]) / r[2])
    return (k - 1.0) * min(r)


def capsule(P, a, b, ra, rb=None):
    """Capsule from a to b, radius ra at a and rb at b."""
    rb = ra if rb is None else rb
    a = np.asarray(a, np.float32); b = np.asarray(b, np.float32)
    ba = b - a
    px, py, pz = P[0] - a[0], P[1] - a[1], P[2] - a[2]
    h = np.clip((px * ba[0] + py * ba[1] + pz * ba[2]) / float(ba @ ba), 0.0, 1.0)
    return _len(px - ba[0] * h, py - ba[1] * h, pz - ba[2] * h) - (ra + (rb - ra) * h)


def rbox(P, c, half, r=0.0):
    qx = np.abs(P[0] - c[0]) - half[0] + r
    qy = np.abs(P[1] - c[1]) - half[1] + r
    qz = np.abs(P[2] - c[2]) - half[2] + r
    return _len(np.maximum(qx, 0), np.maximum(qy, 0), np.maximum(qz, 0)) + np.minimum(np.maximum(np.maximum(qx, qy), qz), 0) - r


def cylinder(P, c, r, h):
    """Upright cylinder (axis y) centred at c, radius r, half-height h."""
    dx = _len(P[0] - c[0], P[2] - c[2]) - r
    dy = np.abs(P[1] - c[1]) - h
    return np.minimum(np.maximum(dx, dy), 0) + _len(np.maximum(dx, 0), np.maximum(dy, 0))


def smin(a, b, k=0.03):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0.0, 1.0)
    return b * (1 - h) + a * h - k * h * (1 - h)


def union(*s):
    out = s[0]
    for x in s[1:]:
        out = np.minimum(out, x)
    return out


def subtract(a, b):
    return np.maximum(a, -b)


def rot_x(P, c, ang):
    """Coordinates rotated about the x axis through c (use to tilt a shape: sdf(rot_x(P, c, a)))."""
    s, co = np.sin(ang), np.cos(ang)
    y, z = P[1] - c[1], P[2] - c[2]
    return (P[0], c[1] + y * co - z * s, c[2] + y * s + z * co)


def rot_z(P, c, ang):
    s, co = np.sin(ang), np.cos(ang)
    x, y = P[0] - c[0], P[1] - c[1]
    return (c[0] + x * co - y * s, c[1] + x * s + y * co, P[2])


def vnoise(P, scale, seed=0):
    """Smooth 3D value noise in 0..1."""
    x, y, z = P[0] * scale + seed * 17.13, P[1] * scale + seed * 5.71, P[2] * scale + seed * 9.37
    ix, iy, iz = np.floor(x), np.floor(y), np.floor(z)
    fx, fy, fz = x - ix, y - iy, z - iz
    fx, fy, fz = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy), fz * fz * (3 - 2 * fz)

    def h(a, b, c):
        v = np.sin(a * 127.1 + b * 311.7 + c * 74.7 + seed) * 43758.5453
        return v - np.floor(v)

    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (fx if dx else 1 - fx) * (fy if dy else 1 - fy) * (fz if dz else 1 - fz)
                out = out + w * h(ix + dx, iy + dy, iz + dz)
    return out


class Sculpt:
    """One rigid part sculpted on a voxel grid. Coordinates are metres in the joint's local space (game space: +x left, +y up, +z forward)."""

    def __init__(self, name, joint, res, bounds, seed=1, scale=1.0):
        self.name, self.joint, self.res, self.scale = name, joint, res, scale          # scale: the whole part is enlarged by this factor when meshed (brutes)
        lo, hi = bounds
        self.lo = tuple(np.floor(np.asarray(lo) / res) * res)          # grid lines sit on multiples of the voxel size
        n = [int(np.ceil((hi[i] - self.lo[i]) / res)) for i in range(3)]
        self.n = n
        xs = self.lo[0] + (np.arange(n[0]) + 0.5) * res
        ys = self.lo[1] + (np.arange(n[1]) + 0.5) * res
        zs = self.lo[2] + (np.arange(n[2]) + 0.5) * res
        X, Y, Z = np.meshgrid(xs, ys, zs, indexing='ij')
        self.P = (X.astype(np.float32), Y.astype(np.float32), Z.astype(np.float32))
        self.occ = np.zeros(n, bool)
        self.slot = np.zeros(n, np.uint8)
        self.f = np.ones(n, np.float32)
        self.glow = np.zeros(n, np.float32)
        self.tex = np.zeros(n, np.uint8)
        self.rng = np.random.default_rng(seed)

    # -- modelling ---------------------------------------------------------------------------
    def _jit(self, mask, f, jit):
        if not jit:
            return f
        return f * (1 + (self.rng.random(self.n, dtype=np.float32) - 0.5) * 2 * jit)

    def fill(self, sdf, slot, f=1.0, glow=0.0, jit=0.0, tex='NONE'):
        m = sdf < 0
        self.occ |= m
        self.slot[m] = slot
        ff = self._jit(m, f, jit)
        self.f[m] = (ff[m] if isinstance(ff, np.ndarray) else ff)
        self.glow[m] = glow
        self.tex[m] = TEX[tex]
        return m

    def carve(self, sdf):
        self.occ &= ~(sdf < 0)

    def paint(self, mask, slot=None, f=None, mul=None, glow=None, jit=0.0):
        """Recolour voxels that exist where `mask` (bool array or sdf<0 array) is true."""
        m = (mask if mask.dtype == bool else mask < 0) & self.occ
        if slot is not None:
            self.slot[m] = slot
        if f is not None:
            ff = self._jit(m, f, jit)
            self.f[m] = ff[m] if isinstance(ff, np.ndarray) else ff
        if mul is not None:
            self.f[m] *= (mul[m] if isinstance(mul, np.ndarray) else mul)
        if glow is not None:
            self.glow[m] = glow
        return m

    def speckle(self, mask, p, slot=None, f=None, glow=None):
        """Recolour a random fraction `p` of the voxels in `mask` (blood, rot, dirt)."""
        m = (mask if mask.dtype == bool else mask < 0) & self.occ & (self.rng.random(self.n) < p)
        return self.paint(m, slot=slot, f=f, glow=glow)

    def texture(self, mask, scale, amount, seed=0):
        """Low-frequency brightness variation (cloth folds, mottled skin)."""
        v = vnoise(self.P, scale, seed + sum(map(ord, self.name)) % 97)
        self.paint(mask, mul=1 + (v - 0.5) * 2 * amount)

    def grain(self, amount=0.035):
        """Fine per-voxel brightness variation over everything."""
        self.f *= 1 + (self.rng.random(self.n, dtype=np.float32) - 0.5) * 2 * amount

    # -- meshing -----------------------------------------------------------------------------
    def mesh_arrays(self):
        """-> (verts (N,3) game space, colours (N,4) 0..1, tris (M,3)) with baked ambient occlusion."""
        occp = np.pad(self.occ, 1)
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
            aos = []
            cp = []
            for kk, (cu, cv) in enumerate(CORNERS_):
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
            return np.zeros((0, 3), np.float32), np.zeros((0, 4), np.float32), np.zeros((0, 3), np.int64)
        cols = np.concatenate(C, 0)
        cols = np.round(cols * 255.0) / 255.0                                # exactly the bytes the game reads back
        return np.concatenate(V, 0) * np.float32(self.scale), cols.astype(np.float32), np.concatenate(T, 0)

    @property
    def voxels(self):
        return int(self.occ.sum())
