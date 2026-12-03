"""
Review renders of the undead (NOT part of the build): builds a creature with blender/enemies.py, colours every voxel with the
game's default palette (src/undead.js: palette x baked light x jitter, glow added like the voxel shader) and renders it with
Workbench to PNG.

  blender -b --factory-startup -P blender/creature_preview.py -- --what zombie,hound --lod 0 --tag r1
      [--variant 0] [--views 1] [--sheets 1] [--close 1] [--frames 12] [--pose idle:0] [--lods 0,1,2 (lod comparison sheet)]

Writes blender/previews/creature-<name>-<tag>-views.png (front / left side / back / 3/4 front / 3/4 back), -close.png (head and
hands), -<clip>.png contact sheets (N frames evenly over the clip, side view on the top rows, 3/4 front below, same camera
for every frame) and -lods.png (the three levels of detail side by side at small size, as seen from far away).
"""
import sys, os, re, math
import numpy as np
import bpy
from mathutils import Vector, Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import enemies  # noqa: E402
from voxlib import to_blender  # noqa: E402

OUT = os.path.join(HERE, 'previews')


def args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    o = {'what': 'zombie', 'lod': 0, 'tag': 'r0', 'variant': 0, 'views': 1, 'sheets': 1, 'close': 1, 'frames': 12, 'pose': 'idle:0', 'lods': ''}
    for i in range(0, len(argv) - 1, 2):
        k = argv[i].lstrip('-')
        o[k] = type(o[k])(argv[i + 1]) if k in o and not isinstance(o[k], str) else argv[i + 1]
    return o


# ---------------------------------------------------------------------------------------------------- palette from the game
def palette(asset, variant):
    src = open(os.path.join(ROOT, 'src', 'undead.js'), encoding='utf8').read()
    base_txt = re.search(r'const base = \{(.*?)\};', src, re.S).group(1)
    pal = {k: int(v, 16) for k, v in re.findall(r'(\w+):\s*0x([0-9a-fA-F]+)', base_txt)}
    block = re.search(r"asset: '%s'(.*?)\n  \}," % asset, src, re.S).group(1)
    vars_ = re.findall(r'pal: \{(.*?)\}', block, re.S)
    if variant < len(vars_):
        pal.update({k: int(v, 16) for k, v in re.findall(r'(\w+):\s*0x([0-9a-fA-F]+)', vars_[variant])})
    table = np.full((256, 3), (255, 0, 255), np.float32)
    for name, i in enemies.UNDEAD_SLOTS.items():
        h = pal.get(name, 0xff00ff)
        table[i] = ((h >> 16) & 255, (h >> 8) & 255, h & 255)
    return table


def recolour(me, table):
    """Col (slot, light, jitter, packed) -> Real: the colour the game draws (linear), glow added like the shader's emissive."""
    ca = me.color_attributes.get('Col')
    n = len(ca.data)
    if not n:
        return
    c = np.empty(n * 4, np.float32)
    ca.data.foreach_get('color', c)
    c = c.reshape(-1, 4)
    slot = np.round(c[:, 0] * 255).astype(int)
    light = c[:, 1]
    jit = 0.5 + c[:, 2]
    packed = np.round(c[:, 3] * 255).astype(int)
    glow = (packed >> 5) / 7.0
    srgb = np.minimum(255, table[slot] * (jit * light)[:, None]) / 255.0
    lin = srgb ** 2.2
    lin = lin * (1 + glow[:, None] * 1.7 * 0.9)
    out = np.concatenate([np.clip(lin, 0, 1), np.ones((n, 1), np.float32)], 1)
    ra = me.color_attributes.new('Real', 'FLOAT_COLOR', 'CORNER')
    ra.data.foreach_set('color', out.ravel())
    me.color_attributes.active_color = ra
    me.color_attributes.render_color_index = me.color_attributes.find('Real')


def ground(size=4.0, cell=0.25):
    """A checkered ground plane at y=0 (helps judge foot contact and sliding)."""
    n = int(size / cell)
    verts, faces, cols = [], [], []
    for i in range(n):
        for j in range(n):
            x0, z0 = -size / 2 + i * cell, -size / 2 + j * cell
            b = len(verts)
            verts += [to_blender((x0, 0, z0)), to_blender((x0 + cell, 0, z0)), to_blender((x0 + cell, 0, z0 + cell)), to_blender((x0, 0, z0 + cell))]
            faces.append((b, b + 1, b + 2, b + 3))
            g = 0.16 if (i + j) % 2 else 0.12
            cols += [(g * 0.9, g, g * 0.8, 1)] * 4
    me = bpy.data.meshes.new('ground')
    me.from_pydata(verts, [], faces)
    ca = me.color_attributes.new('Real', 'FLOAT_COLOR', 'CORNER')
    for li, loop in enumerate(me.loops):
        ca.data[li].color = cols[loop.vertex_index]
    me.color_attributes.active_color = ca
    me.color_attributes.render_color_index = me.color_attributes.find('Real')
    ob = bpy.data.objects.new('ground', me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


# ---------------------------------------------------------------------------------------------------- scene
def setup_render(w, h):
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.display.shading.light = 'FLAT'
    sc.display.shading.color_type = 'VERTEX'
    sc.display.render_aa = '8'
    sc.view_settings.view_transform = 'Standard'
    sc.render.resolution_x, sc.render.resolution_y = w, h
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'
    if not sc.world:
        sc.world = bpy.data.worlds.new('w')
    sc.world.color = (0.32, 0.36, 0.40)
    sc.display.shading.show_object_outline = False


def camera():
    sc = bpy.context.scene
    cam = sc.camera
    if cam is None:
        cd = bpy.data.cameras.new('cam')
        cd.type = 'ORTHO'
        cam = bpy.data.objects.new('cam', cd)
        sc.collection.objects.link(cam)
        sc.camera = cam
    return cam


def aim(cam, target_game, dir_game, scale, dist=12.0):
    """Place the ortho camera looking at target from direction dir (game space, pointing from target to camera)."""
    d = Vector(to_blender(dir_game)).normalized()
    t = Vector(to_blender(target_game))
    cam.location = t + d * dist
    cam.rotation_mode = 'QUATERNION'
    cam.rotation_quaternion = (-d).to_track_quat('-Z', 'Y')
    cam.data.ortho_scale = scale
    cam.data.clip_end = 100


def mesh_objs(rig):
    return [o for o in bpy.context.scene.objects if o.type == 'MESH' and o.name != 'ground']


def bbox(objs):
    """World bbox in game space."""
    lo = np.array([1e9] * 3); hi = -lo
    bpy.context.view_layer.update()
    for o in objs:
        if not len(o.data.vertices):
            continue
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            g = np.array((w.x, w.z, -w.y))
            lo = np.minimum(lo, g); hi = np.maximum(hi, g)
    return lo, hi


def set_clip(clip):
    for o in bpy.context.scene.objects:
        ad = o.animation_data
        if ad:
            for tr in ad.nla_tracks:
                tr.mute = tr.name != clip


def pose(clip, frame):
    set_clip(clip)
    bpy.context.scene.frame_set(int(frame))
    bpy.context.view_layer.update()


def render(path):
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    return path


def load_px(path):
    im = bpy.data.images.load(path)
    w, h = im.size
    a = np.array(im.pixels[:], np.float32).reshape(h, w, 4)
    bpy.data.images.remove(im)
    return a


def save_sheet(tiles, cols, path):
    """tiles: list of (h, w, 4) arrays of equal size, laid out left-to-right, top-to-bottom."""
    h, w = tiles[0].shape[:2]
    rows = (len(tiles) + cols - 1) // cols
    canvas = np.ones((rows * h, cols * w, 4), np.float32) * np.array((0.1, 0.1, 0.1, 1), np.float32)
    for i, t in enumerate(tiles):
        r, c = divmod(i, cols)
        y0 = (rows - 1 - r) * h                      # images are stored bottom-up
        canvas[y0:y0 + h, c * w:(c + 1) * w] = t
        canvas[y0:y0 + h, c * w:c * w + 1] = (0.05, 0.05, 0.05, 1)
        canvas[y0:y0 + 1, c * w:(c + 1) * w] = (0.05, 0.05, 0.05, 1)
    im = bpy.data.images.new('sheet', cols * w, rows * h, alpha=True)
    im.pixels.foreach_set(canvas.ravel())
    im.filepath_raw = path
    im.file_format = 'PNG'
    im.save()
    bpy.data.images.remove(im)
    print('wrote', path)


VIEWS = {'front': (0, 0.08, 1), 'side': (1, 0.08, 0), 'back': (0, 0.08, -1), 'q34': (0.75, 0.25, 1), 'q34b': (-0.8, 0.25, -0.9)}
ASSET_TYPE = {'zombie': 'zombie', 'brute': 'brute', 'crawler': 'crawler', 'hound': 'hound', 'wraith': 'wraith'}


def build(name, lod, variant):
    rig = enemies.BUILDERS[name](lod)
    rig.build(1)
    rig.author()
    table = palette(ASSET_TYPE[name], variant)
    for o in mesh_objs(rig):
        recolour(o.data, table)
    ground()
    return rig


def tile_render(tmp, idx):
    p = os.path.join(tmp, f't{idx:03d}.png')
    render(p)
    return load_px(p)


def main():
    o = args()
    tmp = os.path.join(OUT, '_tmp')
    os.makedirs(tmp, exist_ok=True)
    for name in o['what'].split(','):
        tag = f"creature-{name}-{o['tag']}"
        rig = build(name, int(o['lod']), int(o['variant']))
        cam = camera()
        objs = mesh_objs(rig)
        clip0, fr0 = o['pose'].split(':')
        pose(clip0, int(fr0))
        lo, hi = bbox(objs)
        ctr = (lo + hi) / 2
        size = float(max(hi[1] - lo[1], hi[0] - lo[0], hi[2] - lo[2])) * 1.12
        k = 0
        if o['views']:
            setup_render(420, 520)
            tiles = []
            for v in ('front', 'side', 'back', 'q34', 'q34b'):
                aim(cam, ctr, VIEWS[v], size * 1.0)
                tiles.append(tile_render(tmp, k)); k += 1
            save_sheet(tiles, 5, os.path.join(OUT, tag + '-views.png'))
        if o['close']:
            setup_render(420, 420)
            tiles = []
            heads = [j for j in ('head',) if j in rig.objs]
            for jn in heads + [j for j in ('forearmL', 'forearmR', 'handL', 'armL', 'legFL', 'tail') if j in rig.objs][:2]:
                parts = [ob for ob in objs if ob.parent and (ob.parent.name == jn or (ob.parent.parent and ob.parent.parent.name == jn and jn != 'head'))]
                if jn == 'head':
                    parts = [ob for ob in objs if ob.parent and ob.parent.name in ('head', 'jaw')]
                if not parts:
                    continue
                l2, h2 = bbox(parts)
                c2 = (l2 + h2) / 2
                s2 = float(max(h2 - l2)) * 1.25
                for v in (('front', 'q34', 'side') if jn == 'head' else ('q34', 'side')):
                    aim(cam, c2, VIEWS[v], s2)
                    tiles.append(tile_render(tmp, k)); k += 1
            save_sheet(tiles, 4, os.path.join(OUT, tag + '-close.png'))
        if o['sheets']:
            setup_render(300, 340)
            # one fixed camera for every clip: the union of the poses
            ulo, uhi = lo.copy(), hi.copy()
            for clip, n in rig.clip_frames.items():
                for f in range(0, n + 1, max(1, n // 6)):
                    pose(clip, f)
                    a, b = bbox(objs)
                    ulo = np.minimum(ulo, a); uhi = np.maximum(uhi, b)
            uc = (ulo + uhi) / 2
            us = float(max(uhi - ulo)) * 1.05
            nfr = int(o['frames'])
            for clip, n in rig.clip_frames.items():
                tiles = []
                for v in ('side', 'q34'):
                    aim(cam, uc, VIEWS[v], us)
                    for i in range(nfr):
                        pose(clip, round(i * n / nfr))
                        tiles.append(tile_render(tmp, k)); k += 1
                save_sheet(tiles, nfr // 2, os.path.join(OUT, f'{tag}-{clip}.png'))
        if o['lods']:
            tiles = []
            for lod in [int(x) for x in o['lods'].split(',')]:
                rig = build(name, lod, int(o['variant']))
                setup_render(160, 200)                          # build() starts from an empty scene, so the settings go after it
                cam = camera()
                objs = mesh_objs(rig)
                pose(clip0, int(fr0))
                for v in ('front', 'q34', 'side'):
                    aim(cam, ctr, VIEWS[v], size)
                    tiles.append(tile_render(tmp, k)); k += 1
            save_sheet(tiles, 3, os.path.join(OUT, tag + '-lods.png'))


main()
