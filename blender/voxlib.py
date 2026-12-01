"""
voxlib: voxel-art modelling, rigging and animation inside Blender (run headless: blender -b -P script.py).

A character is a hierarchy of joints (empties) with rigid voxel parts (meshes) parented to them, plus named animation clips
(NLA tracks) of joint rotations. Everything exports to one GLB per character and level of detail.

Mesh data written for the game's voxel shader (see src/assets.js, which turns it into the runtime vertex format):
  COLOR_0 = (palette slot, light, jitter, packed)   each stored as byte/255
    slot    index into the character's palette; the game decides the real colour (outfits, skin tones, zombie variants)
    light   face shade x ambient occlusion, baked here exactly like the game's own voxel builder
    jitter  per-voxel brightness variation, 0.5..1.5 mapped onto 0..1
    packed  bits 0-1 quad corner (edge bevel), bits 2-4 texture id, bits 5-7 glow
Coordinates in this file are "game space": +x is the character's left, +y up, +z forward. Blender is Z-up facing -Y, so
positions are mapped (x, y, z) -> (x, -z, y), which is exactly what the glTF exporter undoes.
"""
import bpy, bmesh, math, json, os, random
from mathutils import Matrix, Euler, Quaternion, Vector

VS = 0.065            # authored voxel size in metres
FPS = 24

FACES = [  # normal, u, v, shade  (same table as the game's voxel.js)
    ((1, 0, 0), (0, 1, 0), (0, 0, 1), 0.82),
    ((-1, 0, 0), (0, 0, 1), (0, 1, 0), 0.72),
    ((0, 1, 0), (0, 0, 1), (1, 0, 0), 1.0),
    ((0, -1, 0), (1, 0, 0), (0, 0, 1), 0.5),
    ((0, 0, 1), (1, 0, 0), (0, 1, 0), 0.9),
    ((0, 0, -1), (0, 1, 0), (1, 0, 0), 0.68),
]
CORNERS = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
NEIGH = [(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)]

TEX = {'NONE': 0, 'GRASS': 1, 'ROCK': 2, 'SAND': 3, 'WOOD': 4, 'LAVA': 5, 'STONE': 6, 'LEAF': 7}


def hash2(i, j):
    h = (i * 374761393 + j * 668265263) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((h ^ (h >> 16)) & 0xFFFFFFFF) / 4294967296.0


def to_blender(v):
    """Game space (x left, y up, z forward) -> Blender space."""
    return (v[0], -v[2], v[1])


_MB = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))     # Blender -> game axes


def quat_to_blender(euler_xyz):
    """A rotation given as three.js-style XYZ Euler angles in game space -> quaternion in Blender space."""
    rg = Euler(euler_xyz, 'ZYX').to_matrix()         # three.js 'XYZ' (Rx*Ry*Rz) == mathutils 'ZYX'
    rb = _MB.transposed() @ rg @ _MB
    return rb.to_quaternion()


def quat_game_to_blender(q):
    """A mathutils Quaternion given in game space -> the same rotation in Blender space."""
    rb = _MB.transposed() @ Quaternion(q).to_matrix() @ _MB
    return rb.to_quaternion()


class Part:
    """One rigid voxel mesh. Voxel coordinates are integers; `origin` (voxel units) is subtracted so the part's pivot is the joint."""

    def __init__(self, name, joint, origin=(0, 0, 0), tex='NONE', seed=1):
        self.name, self.joint, self.origin, self.tex = name, joint, origin, TEX[tex]
        self.v = {}
        self.rng = random.Random(seed)

    def set(self, x, y, z, slot, f=1.0, glow=0.0, tex=None, jit=0.0):
        if jit:
            f = f * (1 + (self.rng.random() - 0.5) * 2 * jit)
        self.v[(x, y, z)] = (slot, f, glow, self.tex if tex is None else TEX[tex])
        return self

    def box(self, x0, y0, z0, x1, y1, z1, slot, f=1.0, glow=0.0, tex=None, jit=0.0):
        for x in range(x0, x1 + 1):
            for y in range(y0, y1 + 1):
                for z in range(z0, z1 + 1):
                    ff = f(x, y, z) if callable(f) else f
                    ss = slot(x, y, z) if callable(slot) else slot
                    self.set(x, y, z, ss, ff, glow, tex, jit)
        return self

    def remove(self, x, y, z):
        self.v.pop((x, y, z), None)

    def ellipsoid(self, cx, cy, cz, rx, ry, rz, slot, f=1.0, glow=0.0, tex=None, jit=0.0, noise=0.0):
        for x in range(math.floor(cx - rx), math.ceil(cx + rx) + 1):
            for y in range(math.floor(cy - ry), math.ceil(cy + ry) + 1):
                for z in range(math.floor(cz - rz), math.ceil(cz + rz) + 1):
                    d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 + ((z - cz) / rz) ** 2
                    if d > 1 + ((self.rng.random() - 0.5) * noise if noise else 0):
                        continue
                    self.set(x, y, z, slot, f, glow, tex, jit)
        return self

    # -- meshing ---------------------------------------------------------------------------
    def _subdivided(self, sub, grain):
        out = {}
        for (x, y, z), (slot, f, glow, tex) in self.v.items():
            for dx in range(sub):
                for dy in range(sub):
                    for dz in range(sub):
                        X, Y, Z = x * sub + dx, y * sub + dy, z * sub + dz
                        g = 1 + (hash2(X * 31 + Z, Y * 17 + Z * 3) - 0.5) * 2 * grain
                        out[(X, Y, Z)] = (slot, f * g, glow, tex)
        return out

    @staticmethod
    def _bevelled(m):
        drop = []
        for (x, y, z), (_, _, glow, _) in m.items():
            if glow > 0:
                continue
            present = 0
            ax = 0
            for a in range(3):
                p = (x + NEIGH[a * 2][0], y + NEIGH[a * 2][1], z + NEIGH[a * 2][2]) in m
                q = (x + NEIGH[a * 2 + 1][0], y + NEIGH[a * 2 + 1][1], z + NEIGH[a * 2 + 1][2]) in m
                present += int(p) + int(q)
                if not (p and q):
                    ax += 1
            if present == 3 and ax == 3:
                drop.append((x, y, z))
        for k in drop:
            del m[k]

    def faces(self, sub=1, bevel=True, grain=0.05, size=VS):
        """-> list of quads: [(pos(game space) x4, normal, (slot, light, f, packed) x4, flip)]"""
        m = self._subdivided(sub, grain) if sub > 1 else dict(self.v)
        if sub == 1:
            m = {k: (s, f * (1 + (hash2(k[0] * 31 + k[2], k[1] * 17 + k[2] * 3) - 0.5) * 2 * grain), g, t) for k, (s, f, g, t) in m.items()}
        if bevel and sub > 1:
            self._bevelled(m)
        o = [c * sub for c in self.origin]
        s = size / sub
        quads = []
        has = lambda x, y, z: (x, y, z) in m
        for (x, y, z), (slot, f, glow, tex) in m.items():
            for n, u, v, shade in FACES:
                if has(x + n[0], y + n[1], z + n[2]):
                    continue
                aos, pos, attrs = [], [], []
                for k, (cu, cv) in enumerate(CORNERS):
                    bx, by, bz = x + n[0], y + n[1], z + n[2]
                    s1 = 1 if has(bx + cu * u[0], by + cu * u[1], bz + cu * u[2]) else 0
                    s2 = 1 if has(bx + cv * v[0], by + cv * v[1], bz + cv * v[2]) else 0
                    c = 1 if has(bx + cu * u[0] + cv * v[0], by + cu * u[1] + cv * v[1], bz + cu * u[2] + cv * v[2]) else 0
                    ao = 0 if (s1 and s2) else 3 - (s1 + s2 + c)
                    aos.append(ao)
                    p = (
                        (x + 0.5 + 0.5 * n[0] + 0.5 * (cu * u[0] + cv * v[0]) - o[0]) * s,
                        (y + 0.5 + 0.5 * n[1] + 0.5 * (cu * u[1] + cv * v[1]) - o[1]) * s,
                        (z + 0.5 + 0.5 * n[2] + 0.5 * (cu * u[2] + cv * v[2]) - o[2]) * s,
                    )
                    pos.append(p)
                    light = shade * (0.6 + 0.4 * (ao / 3))
                    packed = (k & 3) | ((tex & 7) << 2) | (int(round(max(0.0, min(1.0, glow)) * 7)) << 5)
                    attrs.append((slot, light, f, packed))
                quads.append((pos, n, attrs, aos[0] + aos[2] > aos[1] + aos[3]))
        return quads


def _encode(attr):
    slot, light, f, packed = attr
    r = slot / 255.0
    g = max(0.0, min(1.0, light))
    b = max(0.0, min(1.0, (f - 0.5)))               # jitter 0.5..1.5 -> 0..1
    a = packed / 255.0
    # quantise exactly like the 8-bit data the game reads back
    q = lambda t: round(t * 255) / 255.0
    return (q(r), q(g), q(b), q(a))


def _mesh_from_arrays(name, verts, cols, tris):
    """Build a Blender mesh from numpy arrays: game-space vertices (N,3), vertex colours (N,4), triangles (M,3)."""
    import numpy as np
    me = bpy.data.meshes.new(name)
    n, m = len(verts), len(tris)
    vb = np.stack([verts[:, 0], -verts[:, 2], verts[:, 1]], 1).astype(np.float32)      # game space -> Blender space
    me.vertices.add(n)
    me.vertices.foreach_set('co', vb.ravel())
    me.loops.add(m * 3)
    me.loops.foreach_set('vertex_index', tris.astype(np.int32).ravel())
    me.polygons.add(m)
    me.polygons.foreach_set('loop_start', np.arange(m, dtype=np.int32) * 3)
    me.polygons.foreach_set('loop_total', np.full(m, 3, np.int32))
    me.polygons.foreach_set('use_smooth', np.zeros(m, bool))
    me.update()
    ca = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
    ca.data.foreach_set('color', cols[tris.ravel()].astype(np.float32).ravel())
    me.color_attributes.active_color = ca
    me.color_attributes.render_color_index = me.color_attributes.find('Col')
    return me


class Rig:
    def __init__(self, name, vs=VS):
        self.name = name
        self.vs = vs                  # authored voxel size of this character in metres
        self.joints = {}          # name -> (parent, pos in voxel units, rest euler (game space))
        self.order = []
        self.parts = []
        self.objs = {}
        self.sub = 1
        self.clip_frames = {}         # clip name -> length in frames (filled by clip())
        self.author = lambda: None    # characters set this to a function that authors their clips once the rig is built

    def joint(self, name, parent, pos=(0, 0, 0), rot=(0, 0, 0)):
        self.joints[name] = (parent, pos, rot)
        self.order.append(name)
        return name

    def add(self, part):
        self.parts.append(part)
        return part

    # -- scene ---------------------------------------------------------------------------
    def build(self, sub=1, bevel=True):
        self.sub = sub
        bpy.ops.wm.read_factory_settings(use_empty=True)
        sc = bpy.context.scene
        sc.render.fps = FPS
        coll = sc.collection
        for name in self.order:
            o = bpy.data.objects.new(name, None)
            o.empty_display_type = 'ARROWS'
            o.empty_display_size = 0.05
            coll.objects.link(o)
            self.objs[name] = o
        for name in self.order:
            parent, pos, rot = self.joints[name]
            o = self.objs[name]
            if parent:
                o.parent = self.objs[parent]
            o.rotation_mode = 'QUATERNION'
            o.location = to_blender(tuple(c * self.vs for c in pos))
            o.rotation_quaternion = quat_to_blender(rot)
        for part in self.parts:
            if hasattr(part, 'mesh_arrays'):
                me = _mesh_from_arrays(part.name, *part.mesh_arrays())          # high-resolution sculpted part (sculpt.py)
            else:
                me = self._mesh_from_voxels(part, sub, bevel)
            ob = bpy.data.objects.new(part.name, me)
            coll.objects.link(ob)
            ob.parent = self.objs[part.joint]
            self.objs[part.name] = ob
        return self

    def _mesh_from_voxels(self, part, sub, bevel):
        quads = part.faces(sub, bevel, size=self.vs)
        me = bpy.data.meshes.new(part.name)
        bm = bmesh.new()
        lay = bm.loops.layers.float_color.new('Col')
        colours = {}
        for pos, n, attrs, flip in quads:
            vs = [bm.verts.new(to_blender(p)) for p in pos]
            for vtx, a in zip(vs, attrs):
                colours[vtx] = _encode(a)
            idx = ((1, 2, 3), (1, 3, 0)) if flip else ((0, 1, 2), (0, 2, 3))
            for tri in idx:
                try:
                    f = bm.faces.new([vs[i] for i in tri])
                    f.smooth = False
                except ValueError:
                    pass
        bm.faces.ensure_lookup_table()
        for f in bm.faces:
            for loop in f.loops:
                loop[lay] = colours[loop.vert]
        bm.to_mesh(me)
        bm.free()
        me.color_attributes.active_color = me.color_attributes['Col']
        me.color_attributes.render_color_index = me.color_attributes.find('Col')
        return me

    # -- animation -----------------------------------------------------------------------
    def clip(self, name, frames, pose, step=1):
        """
        Author an animation clip. `pose(frame)` -> {joint: {'rot': (rx, ry, rz) game-space radians (three.js XYZ order),
        'pos': (x, y, z) offset from the joint's rest position in voxel units}}. Keys every `step` frames over 0..frames.
        """
        self.clip_frames[name] = frames
        keys = {}
        for fr in list(range(0, frames + 1, step)) + ([frames] if frames % step else []):
            for jn, d in pose(fr).items():
                keys.setdefault(jn, []).append((fr, d))
        for jn, ks in keys.items():
            o = self.objs[jn]
            parent, rest_pos, rest_rot = self.joints[jn]
            act = bpy.data.actions.new(f'{name}.{jn}')
            if not o.animation_data:
                o.animation_data_create()
            o.animation_data.action = act
            for fr, d in ks:
                off = d.get('pos', (0, 0, 0))
                o.rotation_quaternion = quat_game_to_blender(d['quat']) if 'quat' in d else quat_to_blender(d.get('rot', rest_rot))
                o.location = to_blender(tuple((rest_pos[i] + off[i]) * self.vs for i in range(3)))
                o.keyframe_insert('rotation_quaternion', frame=fr)
                o.keyframe_insert('location', frame=fr)
            tr = o.animation_data.nla_tracks.new()
            tr.name = name
            st = tr.strips.new(name, 0, act)
            st.name = name
            o.animation_data.action = None
            # leave the joint at its rest transform
            o.rotation_quaternion = quat_to_blender(rest_rot)
            o.location = to_blender(tuple(c * self.vs for c in rest_pos))

    # -- output --------------------------------------------------------------------------
    def export(self, outdir, tag, meta=None, save_blend=None):
        os.makedirs(outdir, exist_ok=True)
        path = os.path.join(outdir, f'{tag}.glb')
        bpy.ops.export_scene.gltf(
            filepath=path, export_format='GLB', export_yup=True, export_apply=False,
            export_vertex_color='ACTIVE', export_materials='NONE', export_texcoords=False, export_normals=True,
            export_animations=True, export_animation_mode='NLA_TRACKS', export_force_sampling=True, export_frame_range=False,
            export_optimize_animation_size=False, export_optimize_animation_keep_anim_object=True,
            export_extras=False, export_cameras=False, export_lights=False, export_skins=False,
        )
        if meta is not None:
            with open(os.path.join(outdir, f'{self.name}.json'), 'w') as fh:
                json.dump(meta, fh, indent=1)
        if save_blend:
            os.makedirs(os.path.dirname(save_blend), exist_ok=True)
            bpy.ops.wm.save_as_mainfile(filepath=save_blend)
        return path


def parse_args():
    """blender -b -P script.py -- --out DIR --subs 1,2"""
    import sys
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    opts = {'out': 'public/models', 'subs': [1, 2], 'lods': [0, 1, 2], 'blend': None}
    i = 0
    while i < len(argv):
        if argv[i] == '--out':
            opts['out'] = argv[i + 1]; i += 2
        elif argv[i] == '--subs':
            opts['subs'] = [int(s) for s in argv[i + 1].split(',')]; i += 2
        elif argv[i] == '--lods':
            opts['lods'] = [int(s) for s in argv[i + 1].split(',')]; i += 2
        elif argv[i] == '--blend':
            opts['blend'] = argv[i + 1]; i += 2
        else:
            i += 1
    return opts
