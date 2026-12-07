"""
Review renders of the golfer (not part of the game build): builds the rig straight from golfer.py, dresses it in real colours
(a look from src/looks.js: palette colour x baked light x jitter, exactly what src/assets.js computes) and renders PNGs with
the Workbench engine.

  blender -b --factory-startup -P blender/golfer_preview.py -- --out blender/previews --lod 0 --look 0,0,0,0 --what stills,clips

--what: stills (front/side/back/3-4/bag), face (head close-ups), hands (grip close-ups), clips (contact sheets of every clip),
        looks (a line-up of outfits / hair), or a clip name (swing_wood, walk, ...) for just that sheet.
--tag:  suffix for the file names (e.g. r1) so rounds can be compared.
"""
import math, os, re, sys
import numpy as np
import bpy
from mathutils import Vector, Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import golfer as G
from voxlib import _mesh_from_arrays, to_blender

ROOT = os.path.dirname(HERE)


# ------------------------------------------------------------------------------------------------ looks.js -> palettes
def parse_looks():
    src = open(os.path.join(ROOT, 'src', 'looks.js'), encoding='utf8').read()

    def table(name):
        body = re.search(r'export const ' + name + r' = \[(.*?)\];', src, re.S).group(1)
        out = []
        for item in re.findall(r'\{([^{}]*)\}', body):
            d = {}
            for k, v in re.findall(r"(\w+):\s*('[^']*'|0x[0-9a-fA-F]+|null)", item):
                d[k] = None if v == 'null' else (v.strip("'") if v.startswith("'") else int(v, 16))
            out.append(d)
        return out
    return table('OUTFITS'), table('SKINS'), table('HAIRS'), table('CLUBSETS')


def rgb(h):
    return [(h >> 16) & 255, (h >> 8) & 255, h & 255]


def palettes(look):
    O, Sk, H, C = parse_looks()
    o, s, h, c = look
    O, skin, hair = O[o], rgb(Sk[s]['c']), H[h]['c']
    by = dict(polo=rgb(O['polo']), trim=rgb(O['trim']), zip=rgb(O['zip']), belt=rgb(O['belt']), buckle=rgb(O['buckle']), shorts=rgb(O['shorts']),
              cap=rgb(O['cap']), shoe=rgb(O['shoe']), shoe_acc=rgb(O['shoeAcc']), glove=rgb(O['glove']), skin=skin,
              hair=[min(255, v * 0.9) for v in skin] if hair is None else rgb(hair),
              eye=rgb(0x2a1a14), mouth=rgb(0xa8685a), dark=rgb(0x3a3a44), strap=rgb(0x20202a),
              bag=[v * 0.5 for v in rgb(O['polo'])], bag_trim=rgb(O['trim']), cover=rgb(O['polo']), metal=rgb(0xc4c8d0), bstrap=rgb(0x26262c))
    pal = np.full((256, 3), [255, 0, 255], np.float32)
    for name, i in G.SLOTS.items():
        pal[i] = by[name]
    cs = C[c]
    cpal = np.full((256, 3), [255, 0, 255], np.float32)
    for name, i in G.CLUB_SLOTS.items():
        cpal[i] = rgb(cs[name])
    return pal, cpal


def colourise(ob, pal):
    """COLOR_0 (slot, light, jitter, packed) -> a real colour, like src/assets.js colorize() (+ sRGB -> linear for Blender)."""
    me = ob.data
    ca = me.color_attributes['Col']
    n = len(ca.data)
    a = np.empty(n * 4, np.float32)
    ca.data.foreach_get('color', a)
    a = a.reshape(-1, 4)
    slot = np.round(a[:, 0] * 255).astype(int)
    f = (0.5 + a[:, 2]) * a[:, 1]
    col = np.minimum(255, pal[slot] * f[:, None]) / 255.0
    lin = np.power(col, 2.2)
    out = np.concatenate([lin, np.ones((n, 1), np.float32)], 1).astype(np.float32)
    pc = me.color_attributes.get('Prev') or me.color_attributes.new('Prev', 'FLOAT_COLOR', 'CORNER')
    pc.data.foreach_set('color', out.ravel())
    me.color_attributes.active_color = pc
    me.color_attributes.render_color_index = me.color_attributes.find('Prev')


# ------------------------------------------------------------------------------------------------ scene
class Scene:
    def __init__(self, lod, look):
        self.rig = G.build_golfer(lod).build(1)
        self.rig.author()
        self.pal, self.cpal = palettes(look)
        objs = self.rig.objs
        for ob in list(objs.values()):
            if ob.type == 'MESH':
                colourise(ob, self.pal)
        # the clubs: shaft on the `club` joint, head on `clubhead`, as src/golfer.js hangs them
        self.clubs = {}
        for part in G.build_clubs(lod).parts:
            me = _mesh_from_arrays(part.name, *part.mesh_arrays())
            ob = bpy.data.objects.new(part.name, me)
            bpy.context.scene.collection.objects.link(ob)
            ob.parent = objs['club' if part.name.endswith('_shaft') else 'clubhead']
            colourise(ob, self.cpal)
            self.clubs[part.name] = ob
        # the bag set down beside him (src/golfer.js BAG_SPOT, 7.8 cm up)
        bag = objs['m_bag']
        self.bag_stand = bpy.data.objects.new('bag_stand', bag.data)
        bpy.context.scene.collection.objects.link(self.bag_stand)
        self.bag_stand.location = to_blender((0.95, 0.078, -0.6))
        # ground and ball
        bpy.ops.mesh.primitive_plane_add(size=12, location=(0, 0, 0))
        self.ground = bpy.context.object
        gm = self.ground.data
        gc = gm.color_attributes.new('Prev', 'FLOAT_COLOR', 'CORNER')
        for d in gc.data:
            d.color = (0.09, 0.2, 0.07, 1)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.0214, location=(0, 0, 0.0214))
        self.ball = bpy.context.object
        bc = self.ball.data.color_attributes.new('Prev', 'FLOAT_COLOR', 'CORNER')
        for d in bc.data:
            d.color = (0.9, 0.9, 0.9, 1)
        sc = bpy.context.scene
        sc.render.engine = 'BLENDER_WORKBENCH'
        sh = sc.display.shading
        sh.light = 'STUDIO'
        sh.color_type = 'VERTEX'
        sh.show_shadows = True
        sh.shadow_intensity = 0.35
        sh.show_cavity = False
        sc.display.light_direction = (0.45, -0.35, 0.82)
        sc.view_settings.view_transform = 'Standard'
        w = bpy.data.worlds.new('w')
        w.color = (0.32, 0.38, 0.46)
        sc.world = w
        sc.render.film_transparent = False
        sc.render.image_settings.file_format = 'PNG'
        cam = bpy.data.cameras.new('cam')
        self.cam = bpy.data.objects.new('cam', cam)
        sc.collection.objects.link(self.cam)
        sc.camera = self.cam
        self.set_clip(None)

    def set_pose(self, pose):
        """Pose the rig from a golfer.py pose dict (no clip): a neutral stance for the turnaround stills."""
        from voxlib import quat_to_blender, quat_game_to_blender
        self.set_clip(None)
        for name, d in pose.items():
            ob = self.rig.objs[name]
            parent, rest_pos, rest_rot = self.rig.joints[name]
            off = d.get('pos', (0, 0, 0))
            ob.rotation_quaternion = quat_game_to_blender(d['quat']) if 'quat' in d else quat_to_blender(d.get('rot', rest_rot))
            ob.location = to_blender(tuple((rest_pos[i] + off[i]) * self.rig.vs for i in range(3)))
        bpy.context.view_layer.update()

    def set_kind(self, kind):
        for name, ob in self.clubs.items():
            ob.hide_render = not name.startswith(f'm_{kind}_')
        g = G.club_geometry(kind)
        self.ball.location = to_blender((g['ballX'], 0.0214, g['standDist']))

    def set_clip(self, clip, frame=0):
        """Pose the rig: the actions of one clip on every joint (NLA tracks muted), others at rest."""
        for name, ob in self.rig.objs.items():
            ad = ob.animation_data
            if not ad:
                continue
            for tr in ad.nla_tracks:
                tr.mute = True
            act = bpy.data.actions.get(f'{clip}.{name}') if clip else None
            ad.action = act
            if act is not None and hasattr(ad, 'action_slot') and len(act.slots):
                ad.action_slot = act.slots[0]
            if act is None:
                parent, pos, rot = self.rig.joints[name]
                from voxlib import quat_to_blender
                ob.rotation_quaternion = quat_to_blender(rot)
                ob.location = to_blender(tuple(c * self.rig.vs for c in pos))
        bpy.context.scene.frame_set(frame)
        carry = clip in ('walk',) or clip is None
        self.rig.objs['m_bag'].hide_render = not carry
        self.bag_stand.hide_render = carry
        inhand = clip not in ('walk', None)
        for ob in self.clubs.values():
            if not inhand:
                ob.hide_render = True
        self.ball.hide_render = not (clip or '').startswith(('swing', 'strike'))

    def camera(self, eye, target, ortho=None, lens=50):
        c = self.cam
        c.location = Vector(eye)
        d = Vector(target) - Vector(eye)
        c.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
        if ortho:
            c.data.type = 'ORTHO'
            c.data.ortho_scale = ortho
        else:
            c.data.type = 'PERSP'
            c.data.lens = lens
        c.data.clip_start = 0.01

    def render(self, path, w, h):
        sc = bpy.context.scene
        sc.render.resolution_x, sc.render.resolution_y = w, h
        sc.render.resolution_percentage = 100
        sc.render.filepath = path
        bpy.ops.render.render(write_still=True)
        return path

    def world(self, joint, local=(0, 0, 0)):
        bpy.context.view_layer.update()
        return self.rig.objs[joint].matrix_world @ Vector(to_blender(local))


def tile(paths, cols, out):
    """Paste equally sized PNGs into one sheet."""
    imgs = []
    for p in paths:
        im = bpy.data.images.load(p)
        w, h = im.size
        a = np.empty(w * h * 4, np.float32)
        im.pixels.foreach_get(a)
        imgs.append(a.reshape(h, w, 4))
        bpy.data.images.remove(im)
    h, w = imgs[0].shape[:2]
    rows = (len(imgs) + cols - 1) // cols
    sheet = np.ones((rows * h, cols * w, 4), np.float32)
    for i, a in enumerate(imgs):
        r, c = i // cols, i % cols
        y0 = (rows - 1 - r) * h                  # Blender images are stored bottom-up
        sheet[y0:y0 + h, c * w:(c + 1) * w] = a
        sheet[y0:y0 + h, c * w:c * w + 1, :3] = 0.1
        sheet[y0:y0 + 1, c * w:(c + 1) * w, :3] = 0.1
    im = bpy.data.images.new('sheet', cols * w, rows * h, alpha=True)
    im.pixels.foreach_set(sheet.ravel())
    im.filepath_raw = out
    im.file_format = 'PNG'
    im.save()
    bpy.data.images.remove(im)
    for p in paths:
        os.remove(p)
    print('wrote', out)


# game space (x his left, y up, z forward) -> Blender, for camera placement
def gv(x, y, z):
    return to_blender((x, y, z))


VIEWS = {   # name: (eye, target) in game space
    'front': ((0, 1.0, 6), (0, 0.95, 0)),
    'side': ((-6, 1.0, 0.0), (0, 0.95, 0.0)),            # from his right: the in-game camera behind the shot line
    'back': ((0, 1.0, -6), (0, 0.95, 0)),
    'q34': ((-4.2, 1.6, 4.2), (0, 0.95, 0)),
}


def stand_pose():
    pose = {}
    G.legs(pose, G.HIP_Y - 0.01, 0.0, 0.07)
    pose['hips'] = {'rot': (0, 0, 0), 'pos': (0, -0.01 / G.VS, 0)}
    pose['torso'] = {'rot': (0.03, 0, 0)}
    pose['pelvis'] = {'rot': (0.0, 0, 0)}
    pose['head'] = {'rot': (0.0, 0, 0)}
    for s, sg in (('L', 1), ('R', -1)):
        G.place_socket(pose, s, Vector((sg * G.SOCK, 0.0, -0.004)))
        pose[f'arm{s}']['rot'] = (0.05, 0, sg * 0.14)
        pose[f'forearm{s}'] = {'rot': (-0.3, 0, 0)}
    return G.finish(pose)


def stills(S, out, tag):
    files = []
    S.set_pose(stand_pose())
    for v, (e, t) in VIEWS.items():
        S.camera(gv(*e), gv(*t), ortho=2.3)
        files.append(S.render(os.path.join(out, f'_t_{v}.png'), 420, 520))
    tile(files, 4, os.path.join(out, f'golfer-stills{tag}.png'))
    # at address with each club, from the side and 3/4
    files = []
    for kind in G.KINDS:
        S.set_clip(f'swing_{kind}', 0); S.set_kind(kind)
        for v in ('side', 'front', 'q34'):
            e, t = VIEWS[v]
            S.camera(gv(*e), gv(t[0], 0.8, t[2] + 0.5), ortho=2.6)
            files.append(S.render(os.path.join(out, f'_t_{kind}{v}.png'), 420, 420))
    tile(files, 3, os.path.join(out, f'golfer-address{tag}.png'))


def face(S, out, tag):
    files = []
    S.set_pose(stand_pose())
    hp = S.world('head', (0, 0.13, 0.02))
    for ang in (0, 35, 90, 180, -35):
        a = math.radians(ang)
        e = hp + Vector(to_blender((math.sin(a) * 1.2, 0.08, math.cos(a) * 1.2)))
        S.camera(e, hp, ortho=0.42)
        files.append(S.render(os.path.join(out, f'_t_face{ang}.png'), 360, 360))
    tile(files, 5, os.path.join(out, f'golfer-face{tag}.png'))


def hands(S, out, tag):
    files = []
    for kind, clip, fr in (('iron', 'swing', 0), ('iron', 'swing', 12), ('iron', 'swing', 24), ('iron', 'strike', 49), ('wood', 'swing', 0), ('putter', 'swing', 0)):
        S.set_clip(f'{clip}_{kind}', fr); S.set_kind(kind)
        hp = (S.world('forearmL', (0, -0.405, 0.012)) + S.world('forearmR', (0, -0.405, 0.012))) / 2
        for d in ((-1, 0.3, 0.5), (0.2, 0.25, 1)):
            e = hp + Vector(to_blender(d)) * 1.5
            S.camera(e, hp, ortho=0.45)
            files.append(S.render(os.path.join(out, f'_t_h{kind}{clip}{fr}{d[0]}.png'), 300, 300))
    tile(files, 4, os.path.join(out, f'golfer-hands{tag}.png'))


# the swing sheets run the backswing clip and then the strike clip (the downswing to impact at frame 24, then the follow-through)
CLIPS = {'swing_wood': 24, 'swing_iron': 24, 'swing_putter': 24, 'walk': 24, 'bash': 19, 'celebrate': 12}


def sheet(S, clip, out, tag, n=12):
    frames = CLIPS[clip]
    if clip.startswith('swing'):
        kind = clip.split('_')[1]
        fl = [(clip, fr) for fr in (0, 8, 16, 24)] + [(f'strike_{kind}', fr) for fr in (8, 14, 19, 24, 27, 31, 37, 49)]
    elif clip == 'walk':
        fl = [(clip, fr) for fr in range(0, 24, 2)]
        kind = 'iron'
    else:
        fl = [(clip, fr) for fr in sorted(set(round(i * frames / (n - 1)) for i in range(n)))]
        kind = 'iron'
    files = []
    for view in ('side', 'q34', 'front'):
        for c, fr in fl:
            S.set_clip(c, fr); S.set_kind(kind)
            S.set_clip(c, fr)
            e, t = VIEWS[view]
            S.camera(gv(*e), gv(t[0], 1.0, t[2] + (0.4 if clip.startswith('swing') else 0)), ortho=2.9 if clip != 'walk' else 2.3)
            files.append(S.render(os.path.join(out, f'_t_{c}{view}{fr}.png'), 260, 320))
    tile(files, len(fl), os.path.join(out, f'golfer-clip-{clip}{tag}.png'))


def looks(S, out, tag, lod):
    files = []
    for lk in ((0, 0, 0, 0), (1, 1, 1, 1), (2, 2, 2, 2), (3, 3, 3, 3), (4, 0, 4, 4), (5, 1, 5, 5), (6, 2, 3, 0), (7, 3, 1, 1)):
        S.pal, S.cpal = palettes(lk)
        for ob in list(S.rig.objs.values()):
            if ob.type == 'MESH':
                colourise(ob, S.pal)
        for ob in S.clubs.values():
            colourise(ob, S.cpal)
        S.set_pose(stand_pose())
        e, t = VIEWS['q34']
        S.camera(gv(*e), gv(*t), ortho=2.2)
        files.append(S.render(os.path.join(out, f'_t_look{lk[0]}.png'), 260, 340))
        hp = S.world('head', (0, 0.13, 0.02))
        S.camera(hp + Vector(to_blender((-0.5, 0.1, 1.2))), hp, ortho=0.45)
        files.append(S.render(os.path.join(out, f'_t_lookh{lk[0]}.png'), 260, 340))
    tile(files, 8, os.path.join(out, f'golfer-looks{tag}.png'))


if __name__ == '__main__':
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    o = dict(out=os.path.join(HERE, 'previews'), lod='0', look='0,0,0,0', what='stills,face,hands,clips', tag='')
    for i in range(0, len(argv) - 1, 2):
        o[argv[i].lstrip('-')] = argv[i + 1]
    lod = int(o['lod'])
    os.makedirs(o['out'], exist_ok=True)
    S = Scene(lod, tuple(int(x) for x in o['look'].split(',')))
    tag = ('-' + o['tag']) if o['tag'] else ''
    if lod:
        tag = f'-l{lod}' + tag
    for w in o['what'].split(','):
        if w == 'stills':
            stills(S, o['out'], tag)
        elif w == 'face':
            face(S, o['out'], tag)
        elif w == 'hands':
            hands(S, o['out'], tag)
        elif w == 'clips':
            for c in CLIPS:
                sheet(S, c, o['out'], tag)
        elif w == 'looks':
            looks(S, o['out'], tag, lod)
        elif w in CLIPS:
            sheet(S, w, o['out'], tag)
        elif w == 'debug':
            S.set_clip(None)
            bpy.context.view_layer.update()
            for n in ('arms', 'armL', 'forearmL', 'm_armL', 'm_foreL', 'club', 'shoulders'):
                ob = S.rig.objs[n]
                print('DBG', n, tuple(round(v, 3) for v in ob.matrix_world.translation), ob.hide_render, tuple(round(v, 3) for v in ob.rotation_quaternion))
    print('preview done')
