"""
The undead, sculpted and animated in Blender at high resolution.

  blender -b --factory-startup -P blender/enemies.py -- --out public/models --lods 0,1,2 --blend blender/src

The zombie golfer follows the pixel-art reference: bright green skin, grey quiff over dark hair, wide googly eyes, a red open mouth,
a torn white shirt over a red waistband, ragged khaki trousers, big tan boots, bandaged hands and a golf club held up ready to swing.
The fairway brute is a horned ogre with a furnace in its chest. Also: crawler, hellhound, caddie wraith.
Every character has the clips  walk / attack / idle.  Level of detail = the same sculpt re-sampled on coarser voxels (LOD 0/1/2).
Voxel colours are palette slots (UNDEAD_SLOTS); the game colours each variant.
"""
import math, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from voxlib import *
from sculpt import *

UNDEAD_SLOTS = dict(skin=1, skin_rot=2, shirt=3, shirt_dark=4, pants=5, pants_dark=6, belt=7, shoe=8, sole=9, eye_white=10, pupil=11, mouth=12,
                    mouth_dark=13, tooth=14, hair=15, hair_dark=16, bandage=17, blood=18, bone=19, claw=20, club_shaft=21, club_head=22,
                    club_grip=23, eye=24, ember=25, cloak=26, cloak_dark=27, fur=28, fur_dark=29, dark=30)
Z = UNDEAD_SLOTS
S = math.sin
RES = {'zombie': {0: 0.0145, 1: 0.026, 2: 0.05}, 'brute': {0: 0.024, 1: 0.042, 2: 0.075}, 'crawler': {0: 0.0145, 1: 0.026, 2: 0.05},
       'hound': {0: 0.015, 1: 0.027, 2: 0.052}, 'wraith': {0: 0.02, 1: 0.038, 2: 0.07}}
FPS_ = 24


def ragged(P, y0, amp, scale, seed=0):
    """A jagged horizontal boundary height (torn hems and cuffs)."""
    return y0 + amp * (vnoise((P[0], P[1] * 0, P[2]), scale, seed) - 0.5) * 2


def kf(u, keys):
    """A value keyed over a clip: keys = ((u, value[, ease]), ...). `ease` is how the value arrives at that key: 's' smooth (default),
    'in' accelerating (a blow landing), 'out' decelerating, 'lin'."""
    if u <= keys[0][0]:
        return keys[0][1]
    for a, b in zip(keys, keys[1:]):
        if u <= b[0]:
            x = (u - a[0]) / (b[0] - a[0])
            e = b[2] if len(b) > 2 else 's'
            x = x * x * (3 - 2 * x) if e == 's' else x * x if e == 'in' else 1 - (1 - x) ** 2 if e == 'out' else x
            return a[1] + (b[1] - a[1]) * x
    return keys[-1][1]


def top_y(p, x, z):
    """Height of the top surface of a sculpt above (x, z)."""
    i, k = int((x - p.lo[0]) / p.res), int((z - p.lo[2]) / p.res)
    col = np.nonzero(p.occ[i, :, k])[0]
    return p.lo[1] + (col.max() + 1) * p.res if len(col) else 0.0


def flame(p, a, b, r):
    """A tongue of fire from a to b: white-hot at the root, dimmer at the tip."""
    a, b = np.asarray(a, np.float32), np.asarray(b, np.float32)
    m = p.fill(capsule(p.P, a, b, max(r, 0.72 * p.res), max(r * 0.25, 0.5 * p.res)), Z['ember'], glow=1.0, f=1.15)
    ba = b - a
    t = ((p.P[0] - a[0]) * ba[0] + (p.P[1] - a[1]) * ba[1] + (p.P[2] - a[2]) * ba[2]) / float(ba @ ba)
    p.paint(m & (t > 0.55), glow=0.6, f=0.9)


def attached(p, seed):
    """Drop the voxels that are not connected to `seed` (a mask): no scraps left hanging in the air."""
    keep = seed & p.occ
    while True:
        g = keep.copy()
        g[1:] |= keep[:-1]; g[:-1] |= keep[1:]
        g[:, 1:] |= keep[:, :-1]; g[:, :-1] |= keep[:, 1:]
        g[:, :, 1:] |= keep[:, :, :-1]; g[:, :, :-1] |= keep[:, :, 1:]
        g &= p.occ
        if g.sum() == keep.sum():
            break
        keep = g
    p.occ &= keep


def cracks(p, sdf, region, scale, seed):
    """Glowing veins in the hide: the contour lines of a noise field, on the surface, inside `region`."""
    w = min(0.085, 0.6 * p.res * scale)
    m = (np.abs(vnoise(p.P, scale, seed) - 0.5) < w) & (sdf > -2.5 * p.res) & region
    p.paint(m, slot=Z['ember'], glow=0.85, f=1.0)


# =============================================================================================== zombie golfer
def zombie(lod):
    """The zombie golfer of the pixel-art reference, hunched and slack-jawed: a torn white shirt open over its ribs and down its spine,
    ragged khaki trousers, big tan boots, bandaged hands, and a golf club in the right one."""
    res = RES['zombie'][lod]
    T = lambda r: max(r, 0.72 * res)
    YM, HJ = 0.048, 0.07                                                                                    # the mouth line and the jaw hinge, heights in the head
    rig = Rig('zombie', 1.0)
    J = rig.joint
    J('root', None)
    J('hips', 'root', (0, 0.80, 0))
    for s, sx in (('L', 1), ('R', -1)):
        J(f'thigh{s}', 'hips', (sx * 0.105, 0, 0)); J(f'shin{s}', f'thigh{s}', (0, -0.40, 0)); J(f'foot{s}', f'shin{s}', (0, -0.31, 0))
    J('torso', 'hips')
    J('head', 'torso', (0, 0.62, 0))
    J('jaw', 'head', (0, HJ, 0))
    for s, sx in (('L', 1), ('R', -1)):
        J(f'upperarm{s}', 'torso', (sx * 0.235, 0.51, 0)); J(f'forearm{s}', f'upperarm{s}', (0, -0.29, 0))

    for i, (s, sx) in enumerate((('L', 1), ('R', -1))):
        sd = 100 + i * 10
        # ---- thigh: ragged khaki trousers over green legs
        p = Sculpt(f'm_thigh{s}', f'thigh{s}', res, ((-0.15, -0.44, -0.15), (0.15, 0.13, 0.15)), seed=sd + 1)
        P = p.P
        leg = smin(capsule(P, (0, 0.02, 0), (0, -0.40, 0.0), 0.076, 0.052), sphere(P, (0, -0.40, 0.0), 0.05), 0.02)
        p.fill(leg, Z['skin'], jit=0.04)
        hem = ragged(P, -0.27 if s == 'L' else -0.33, 0.06, 9, sd)
        pants = (capsule(P, (0, 0.03, 0), (0, -0.36, 0.0), 0.098, 0.088) < 0) & (P[1] > hem)
        m = p.fill(np.where(pants, -1.0, 1.0), Z['pants'], jit=0.04)
        p.texture(m, 14, 0.1, sd)
        p.paint(m & (P[1] < hem + 0.02), slot=Z['pants_dark'])                                              # the frayed hem
        p.paint(m & (sx * P[0] > 0.085) & (np.abs(P[2]) < 0.012), slot=Z['pants_dark'])                     # outer seam
        p.paint(sphere(P, (sx * 0.06, -0.13, 0.075), 0.038), slot=Z['skin_rot'])                            # a tear
        if s == 'R':                                                                                        # a pocket, turned out
            p.paint(m & (rbox(P, (sx * 0.075, -0.06, 0.03), (0.05, 0.05, 0.045)) < 0) & (rbox(P, (sx * 0.075, -0.06, 0.03), (0.05, 0.038, 0.033)) > 0), slot=Z['pants_dark'])
        p.speckle(p.slot == Z['pants'], 0.04, slot=Z['blood'])
        p.speckle(p.slot == Z['skin'], 0.2, slot=Z['skin_rot'])
        if s == 'L':
            p.fill(capsule(P, (0.02, -0.38, 0.045), (0.02, -0.43, 0.045), 0.012), Z['bone'])
        p.grain()
        rig.add(p)
        # ---- shin: bare, with bandage wraps on one leg and the bone showing on the other
        p = Sculpt(f'm_shin{s}', f'shin{s}', res, ((-0.1, -0.35, -0.12), (0.1, 0.07, 0.1)), seed=sd + 2)
        P = p.P
        shin = smin(capsule(P, (0, 0, 0), (0, -0.30, 0.0), 0.05, 0.036), ellipsoid(P, (0, -0.1, -0.02), (0.052, 0.1, 0.058)), 0.03)
        p.fill(smin(shin, sphere(P, (0, -0.31, 0), 0.042), 0.02), Z['skin'], jit=0.05)
        p.speckle(p.slot == Z['skin'], 0.22, slot=Z['skin_rot'])
        if s == 'R':
            wrap = (capsule(P, (0, -0.1, 0), (0, -0.22, 0), 0.058) < 0) & (np.abs(P[0]) < 0.07)
            p.fill(np.where(wrap, -1.0, 1.0), Z['bandage'], jit=0.03)
            p.paint(np.sin((P[1] + 0.5 * P[2]) * 120) > 0.2, f=0.8)
        else:
            p.paint(capsule(P, (0.015, -0.05, 0.04), (0.015, -0.17, 0.04), 0.024), slot=Z['skin_rot'])
            p.fill(capsule(P, (0.015, -0.06, 0.04), (0.015, -0.16, 0.043), 0.011), Z['bone'])
            p.fill(capsule(P, (0.015, -0.06, 0.04), (-0.005, -0.06, 0.04), 0.012), Z['bone'])
        p.grain()
        rig.add(p)
        # ---- boot: big, tan, scuffed
        p = Sculpt(f'm_foot{s}', f'foot{s}', res, ((-0.09, -0.12, -0.14), (0.09, 0.05, 0.28)), seed=sd + 3)
        P = p.P
        boot = smin(rbox(P, (0, -0.05, 0.075), (0.06, 0.045, 0.16), 0.035), ellipsoid(P, (0, -0.05, 0.17), (0.062, 0.05, 0.085)), 0.04)
        boot = smin(boot, ellipsoid(P, (0, -0.02, -0.04), (0.055, 0.07, 0.06)), 0.03)
        p.fill(boot, Z['shoe'], jit=0.05)
        p.carve(capsule(P, (0, 0.02, -0.01), (0, -0.04, -0.01), 0.045))
        p.fill(rbox(P, (0, -0.095, 0.075), (0.062, 0.012, 0.165), 0.01), Z['sole'])
        p.speckle(p.slot == Z['shoe'], 0.12, slot=Z['sole'], f=1.0)
        p.paint((P[2] > 0.19) & (P[1] > -0.09), f=0.88)
        for j in range(4):
            zz = 0.0 + j * 0.035
            p.fill(capsule(P, (-0.035, -0.012 - 0.1 * zz, zz), (0.035, -0.012 - 0.1 * zz, zz), 0.0065), Z['shirt'])        # laces
        if s == 'L':
            p.carve(ellipsoid(P, (0.0, -0.05, 0.215), (0.03, 0.03, 0.03)))                                                 # a split toe
            p.fill(capsule(P, (0.0, -0.065, 0.17), (0.0, -0.065, 0.235), 0.017), Z['bone'])
        p.grain()
        rig.add(p)

    # ---- pelvis: the seat of the trousers (its own part, so the body can lurch about over the legs)
    p = Sculpt('m_hips', 'hips', res, ((-0.2, -0.13, -0.14), (0.2, 0.11, 0.14)), seed=119)
    P = p.P
    p.fill(np.maximum(ellipsoid(P, (0, 0.0, 0), (0.14, 0.105, 0.085)), P[1] - 0.1), Z['pants_dark'])        # hidden under the waistband until the body leans
    m = p.fill(np.maximum(ellipsoid(P, (0, 0.0, 0), (0.165, 0.11, 0.105)), P[1] - 0.045), Z['pants'], jit=0.04)
    p.texture(m, 14, 0.1, 100)
    p.paint(m & (np.abs(P[0]) < 0.008) & (P[2] > 0) & (P[1] > -0.07), slot=Z['pants_dark'])                 # fly
    for sx in (-1, 1):                                                                                      # back pockets
        p.paint(m & (rbox(P, (sx * 0.075, -0.02, -0.08), (0.04, 0.035, 0.05)) < 0) & (rbox(P, (sx * 0.075, -0.026, -0.08), (0.03, 0.03, 0.05)) > 0), slot=Z['pants_dark'])
    p.speckle(p.slot == Z['pants'], 0.04, slot=Z['blood'])
    p.grain()
    rig.add(p)

    # ---- torso: torn white shirt, bare belly, red waistband, ribs showing in front and the spine behind
    p = Sculpt('m_torso', 'torso', res, ((-0.32, 0.0, -0.22), (0.32, 0.75, 0.21)), seed=120)
    P = p.P
    body = smin(ellipsoid(P, (0, 0.0, 0), (0.165, 0.11, 0.105)), ellipsoid(P, (0, 0.17, -0.005), (0.145, 0.15, 0.095)), 0.05)
    body = smin(body, ellipsoid(P, (0, 0.34, 0), (0.18, 0.14, 0.11)), 0.05)
    body = smin(body, ellipsoid(P, (0, 0.46, 0.005), (0.2, 0.14, 0.115)), 0.05)
    body = smin(body, capsule(P, (-0.19, 0.54, 0), (0.19, 0.54, 0), 0.07), 0.05)
    body = smin(body, ellipsoid(P, (0, 0.47, -0.06), (0.15, 0.12, 0.085)), 0.04)                            # a hunched back
    p.fill(np.maximum(body, 0.035 - P[1]), Z['skin'], jit=0.04)
    p.paint(P[1] < 0.115, slot=Z['belt'])
    p.paint(P[1] < 0.115, mul=np.where(np.sin(P[1] * 2 * math.pi / 0.03) > 0.3, 0.86, 1.0))                 # ribbed elastic
    shirt = (P[1] > ragged(P, 0.235, 0.05, 8, 100)) & p.occ
    p.paint(shirt, slot=Z['shirt'], jit=0.03)
    p.texture(shirt, 11, 0.07, 100)
    p.paint(shirt & (np.abs(P[0]) < 0.012) & (P[2] > 0.02) & (P[1] < 0.56), slot=Z['shirt_dark'])           # the placket and its buttons
    if lod < 2:
        for y in (0.29, 0.36, 0.43, 0.5):
            p.paint(shirt & (capsule(P, (0, y, 0.04), (0, y, 0.2), 0.0095) < 0), slot=Z['club_grip'])
    p.paint(ellipsoid(P, (0.09, 0.37, 0.1), (0.07, 0.09, 0.06)), slot=Z['skin_rot'])                        # torn open chest
    for j in range(3):
        p.fill(capsule(P, (0.03, 0.33 + j * 0.045, 0.108), (0.15, 0.345 + j * 0.045, 0.085), 0.0085), Z['bone'])   # ribs
    p.paint(ellipsoid(P, (-0.1, 0.18, 0.09), (0.06, 0.04, 0.06)), slot=Z['skin_rot'])
    torn = (ellipsoid(P, (0.0, 0.37, -0.13), (0.05, 0.13, 0.08)) < 0) & p.occ                               # ...and torn open down the back
    p.paint(torn, slot=Z['skin_rot'])
    spine = (body < 0.016) &(np.abs(P[0]) < 0.014) & (P[2] < -0.05) & (P[1] > 0.26) & (P[1] < 0.5) & (np.sin(P[1] * 2 * math.pi / 0.05) > -0.2)
    p.fill(np.where(spine, -1.0, 1.0), Z['bone'])
    p.speckle(p.slot == Z['shirt'], 0.06, slot=Z['blood'])
    p.paint(ellipsoid(P, (-0.06, 0.42, 0.11), (0.07, 0.06, 0.05)), slot=Z['blood'], jit=0.05)               # a stain
    p.fill(union(ellipsoid(P, (0.075, 0.585, 0.04), (0.055, 0.03, 0.05)), ellipsoid(P, (-0.075, 0.585, 0.04), (0.055, 0.03, 0.05))), Z['shirt'])   # collar flaps
    p.paint(P[1] > 0.575, f=0.92)
    p.fill(capsule(P, (0, 0.55, 0), (0, 0.69, 0.0), 0.052, 0.05), Z['skin'], jit=0.04)                      # neck
    p.paint(np.abs(P[1] - 0.645) < 0.006, slot=Z['skin_rot'])                                               # a seam round the neck
    p.grain()
    rig.add(p)

    # ---- head: big, with googly eyes, a red mouth hanging open and a grey quiff
    def skull(P):
        sk = smin(ellipsoid(P, (0, 0.15, -0.005), (0.112, 0.128, 0.115)), ellipsoid(P, (0, 0.07, 0.04), (0.085, 0.075, 0.085)), 0.05)
        return smin(sk, ellipsoid(P, (0, 0.04, 0.06), (0.06, 0.04, 0.06)), 0.03)

    def lips(P):
        return ellipsoid(P, (0, YM, 0.108), (0.068, 0.024, 0.05)) < 0

    p = Sculpt('m_head', 'head', res, ((-0.19, -0.05, -0.19), (0.19, 0.42, 0.24)), seed=130)
    P = p.P
    sk = skull(P)
    head = union(sk, ellipsoid(P, (0, 0.105, 0.118), (0.02, 0.03, 0.02)),
                 ellipsoid(P, (0.114, 0.13, -0.008), (0.014, 0.042, 0.03)), ellipsoid(P, (-0.114, 0.13, -0.008), (0.014, 0.042, 0.03)))
    p.fill(np.where((P[1] < YM) & (P[2] > 0.02), 1.0, head), Z['skin'], jit=0.04)                          # the lower jaw is its own part
    p.speckle(vnoise(P, 18, 100) > 0.7, 0.8, slot=Z['skin_rot'])
    p.carve(sphere(P, (0.125, 0.165, -0.02), 0.02))                                                         # a bite out of one ear
    hair_top = (ellipsoid(P, (0, 0.205, -0.01), (0.125, 0.115, 0.125)) < 0) & (P[1] > 0.175) & (P[2] < 0.1)
    p.fill(np.where(hair_top, -1.0, 1.0), Z['hair'], jit=0.06)
    p.fill(ellipsoid(P, (0, 0.285, 0.05), (0.06, 0.045, 0.085)), Z['hair'], f=1.05, jit=0.05)              # quiff
    p.fill(ellipsoid(P, (0, 0.30, 0.0), (0.045, 0.04, 0.07)), Z['hair'], f=1.1, jit=0.05)
    if lod < 2:                                                                                             # a few tufts gone astray
        for a, b in (((0.03, 0.3, 0.09), (0.045, 0.32, 0.135)), ((-0.04, 0.31, 0.02), (-0.07, 0.34, 0.01)), ((0.0, 0.31, -0.05), (0.015, 0.33, -0.095))):
            p.fill(capsule(P, a, b, 0.026, 0.016), Z['hair'], f=1.1, jit=0.05)
    p.texture(p.slot == Z['hair'], 22, 0.16, 7)
    side = (ellipsoid(P, (0, 0.15, -0.005), (0.121, 0.136, 0.123)) < 0) & ((np.abs(P[0]) > 0.088) | (P[2] < -0.03)) & (P[1] > 0.085) & (P[1] < 0.2)
    p.fill(np.where(side, -1.0, 1.0), Z['hair_dark'], jit=0.08)
    p.paint(sphere(P, (0.075, 0.25, -0.075), 0.05), slot=Z['blood'], jit=0.05)                              # the scalp split to the bone
    p.paint(sphere(P, (0.075, 0.25, -0.075), 0.034), slot=Z['bone'], jit=0.04)
    for sx, (rx, ry, rz), pr in ((1, (0.035, 0.045, 0.022), 0.0135), (-1, (0.04, 0.052, 0.025), 0.0175)):
        c = (sx * 0.05, 0.165 - (0.007 if sx < 0 else 0), 0.1)
        p.paint(ellipsoid(P, (c[0], c[1] - 0.02, c[2]), (rx + 0.012, ry + 0.008, rz + 0.01)), slot=Z['skin_rot'])   # sunken sockets
        p.fill(ellipsoid(P, c, (rx, ry, rz)), Z['eye_white'])
        p.fill(sphere(P, (c[0] - sx * 0.01, c[1] - 0.006, c[2] + rz * 0.85), pr), Z['pupil'])
    p.paint(capsule(P, (-0.095, 0.2, 0.09), (0.095, 0.2, 0.09), 0.012), mul=0.9)                           # brow shadow
    p.paint(lips(P), slot=Z['mouth'])                                                                      # the upper lip, the roof of the mouth, top teeth
    p.paint((sk < -1.2 * res) & (P[1] < YM + 2 * res) & (P[2] > 0.02 - 2 * res), slot=Z['mouth_dark'])
    for tx in (-0.03, -0.01, 0.012, 0.032):
        p.fill(rbox(P, (tx, YM - 0.005, 0.108), (0.0085, 0.0095, 0.006), 0.003), Z['tooth'])
    p.paint(ellipsoid(P, (0.078, 0.075, 0.062), (0.02, 0.024, 0.03)), slot=Z['mouth_dark'])                # a hole in the cheek
    p.grain(0.03)
    rig.add(p)

    p = Sculpt('m_jaw', 'jaw', res, ((-0.11, -0.09, -0.01), (0.11, 0.03, 0.16)), seed=131)
    P = p.P
    Ph = (P[0], P[1] + HJ, P[2])                                                                            # the same skull, seen from the hinge
    sk = skull(Ph)
    p.fill(np.maximum(np.maximum(sk, Ph[1] - YM), 0.02 - P[2]), Z['skin'], jit=0.04)
    p.speckle(vnoise(Ph, 18, 100) > 0.7, 0.8, slot=Z['skin_rot'])
    p.paint(lips(Ph), slot=Z['mouth'])
    p.paint((sk < -1.2 * res) & (Ph[1] > YM - 2 * res), slot=Z['mouth_dark'])
    p.fill(ellipsoid(Ph, (0, YM, 0.07), (0.032, 0.012, 0.04)), Z['mouth'], f=0.85)                          # tongue
    for tx in (-0.022, 0.002, 0.026):
        p.fill(rbox(Ph, (tx, YM + 0.006, 0.106), (0.0085, 0.009, 0.006), 0.003), Z['tooth'])
    p.fill(capsule(Ph, (0.05, 0.035, 0.105), (0.056, -0.012, 0.1), 0.0085, 0.006), Z['blood'])              # a trickle from the corner
    p.grain(0.03)
    rig.add(p)

    # ---- arms: short white sleeves, green forearms, bandaged hands; the right hand holds a golf club
    for i, (s, sx) in enumerate((('L', 1), ('R', -1))):
        sd = 140 + i
        p = Sculpt(f'm_upperarm{s}', f'upperarm{s}', res, ((-0.12, -0.35, -0.12), (0.12, 0.1, 0.12)), seed=sd)
        P = p.P
        up = smin(capsule(P, (0, 0, 0), (0, -0.30, 0), 0.058, 0.047), sphere(P, (0, 0.0, 0), 0.062), 0.03)
        p.fill(smin(up, sphere(P, (0, -0.30, 0), 0.046), 0.02), Z['skin'], jit=0.04)
        cuff = ragged(P, -0.165, 0.035, 10, sd)
        m = p.fill(np.where((capsule(P, (0, 0.025, 0), (0, -0.19, 0), 0.07, 0.066) < 0) & (P[1] > cuff), -1.0, 1.0), Z['shirt'], jit=0.03)
        p.texture(m, 12, 0.06, sd)
        p.paint(m & (P[1] < cuff + 0.02), slot=Z['shirt_dark'])                                             # the cuff
        p.speckle(p.slot == Z['shirt'], 0.06, slot=Z['blood'])
        p.speckle(p.slot == Z['skin'], 0.2, slot=Z['skin_rot'])
        if s == 'L':                                                                                        # where it was bitten
            p.paint(sphere(P, (0.03, -0.25, 0.035), 0.036), slot=Z['skin_rot'])
            p.paint(sphere(P, (0.03, -0.25, 0.035), 0.022), slot=Z['blood'], jit=0.05)
        p.grain()
        rig.add(p)

        club = s == 'R'
        p = Sculpt(f'm_forearm{s}', f'forearm{s}', res, ((-0.12, -0.5, -0.2), (0.12, 0.08, 0.98 if club else 0.2)), seed=sd + 5)
        P = p.P
        fa = smin(capsule(P, (0, 0, 0), (0, -0.25, 0.0), 0.047, 0.037), sphere(P, (0, 0.0, 0), 0.047), 0.02)
        p.fill(fa, Z['skin'], jit=0.04)
        p.speckle(p.slot == Z['skin'], 0.2, slot=Z['skin_rot'])
        if s == 'L':
            p.paint(capsule(P, (0.0, -0.09, 0.04), (0.0, -0.17, 0.04), 0.022), slot=Z['skin_rot'])
            p.fill(capsule(P, (0.0, -0.1, 0.04), (0.0, -0.16, 0.043), 0.011), Z['bone'])
        p.fill(capsule(P, (0, -0.19, 0), (0, -0.25, 0), 0.054), Z['bandage'], jit=0.03)
        if club:
            fist = smin(rbox(P, (0, -0.305, 0.01), (0.043, 0.05, 0.047), 0.03), capsule(P, (0.0, -0.3, 0.05), (0.0, -0.33, 0.05), 0.04), 0.02)
            p.fill(fist, Z['bandage'], jit=0.04)
            p.paint(np.sin((P[1] + 0.7 * P[2]) * 150) > 0.2, f=0.8)
            p.fill(capsule(P, (0, -0.31, -0.12), (0, -0.31, 0.78), max(0.0125, res * 0.74)), Z['club_shaft'])              # the club: shaft...
            p.fill(capsule(P, (0, -0.31, -0.12), (0, -0.31, 0.2), 0.0145), Z['club_grip'])
            hd = smin(rbox(P, (0, -0.36, 0.835), (0.018, 0.058, 0.045), 0.012), capsule(P, (0, -0.31, 0.78), (0, -0.345, 0.82), 0.013), 0.015)
            m = p.fill(hd, Z['club_head'])                                                                     # ...and a white head
            p.paint(P[1] < -0.395, f=0.85)
            p.speckle(m & (P[2] > 0.84), 0.25, slot=Z['blood'])                                                # it has been used
        else:
            hand = smin(rbox(P, (0, -0.31, 0.0), (0.04, 0.045, 0.04), 0.022), union(
                *[capsule(P, (x, -0.33, 0.015), (x * 1.5, -0.37, 0.095), 0.0105) for x in (-0.027, -0.009, 0.009, 0.027)]), 0.015)
            hand = smin(hand, capsule(P, (-0.04, -0.29, 0.02), (-0.07, -0.33, 0.06), 0.013, 0.0105), 0.012)        # thumb
            p.fill(hand, Z['bandage'], jit=0.04)
            p.paint(np.sin((P[1] + 0.7 * P[2]) * 150) > 0.2, f=0.8)
            for x in (-0.027, -0.009, 0.009, 0.027):
                p.fill(sphere(P, (x * 1.5, -0.372, 0.1), 0.009), Z['claw'])
            p.fill(sphere(P, (-0.072, -0.333, 0.064), 0.009), Z['claw'])
            if lod < 2:                                                                                     # a loose end of bandage trailing from the wrist
                tail = np.maximum(np.maximum(np.abs(P[0] - 0.02 - 0.012 * np.sin(P[2] * 60)) - T(0.006), np.abs(P[1] + 0.22 + 0.25 * P[2]) - 0.016),
                                  np.maximum(P[2] + 0.03, -0.125 - P[2]))
                p.fill(tail, Z['bandage'], f=0.9, jit=0.04)
        p.grain()
        rig.add(p)

    # ---- clips
    def stand():
        p = {n: {'rot': [0.0, 0.0, 0.0]} for n in rig.order if n != 'root'}
        p['hips']['pos'] = [0.0, 0.0, 0.0]
        return p

    def leg(p, s, th, flex, out=0.0, lean=0.0):
        """One leg: thigh swing, knee bend, the boot rolling from heel to toe."""
        sg = 1 if s == 'L' else -1
        p[f'thigh{s}']['rot'] = [th, 0, sg * out + lean]
        p[f'shin{s}']['rot'] = [flex, 0, 0]
        p[f'foot{s}']['rot'] = [0.08 - 0.8 * (p['hips']['rot'][0] + th + flex), 0, -(sg * out + lean)]

    def plant(p):
        """Set the height of the hips so that the lower foot stands on the ground."""
        ext = []
        for s in 'LR':
            a = p['hips']['rot'][0] + p[f'thigh{s}']['rot'][0]
            ext.append(0.107 + 0.40 * math.cos(a) + 0.31 * math.cos(a + p[f'shin{s}']['rot'][0]))
        p['hips']['pos'][1] = max(ext) - 0.80
        return p

    def walk(f):
        """A lurching shamble: the body pitches over each foot as it lands, the right leg drags stiff, the head lolls and the jaw
        hangs, the left hand gropes ahead and the club wags in the right."""
        ph = 4 * math.pi * f / 48                                                                           # two strides to the clip...
        hf = ph / 2                                                                                         # ...and a slower roll that makes them unequal
        c = math.cos(ph)
        p = stand()
        p['hips'].update(rot=[0.06, 0.12 * S(ph), 0.05 * c], pos=[0.03 * c, 0, 0])
        p['torso']['rot'] = [0.2 + 0.07 * S(2 * ph + 3.7) + 0.05 * S(hf + 1.0), -0.2 * S(ph), -0.13 * c - 0.04 * S(hf)]
        p['head']['rot'] = [-0.1 + 0.08 * S(2 * ph + 2.6), 0.12 * S(hf + 2.0), 0.22 + 0.1 * S(hf)]
        p['jaw']['rot'][0] = 0.32 + 0.2 * S(hf + 0.5) + 0.06 * S(2 * ph)
        p['upperarmL']['rot'] = [-1.43 + 0.1 * S(ph + 1.0) + 0.05 * S(hf), 0, 0.1 + 0.06 * S(hf + 1.0)]
        p['forearmL']['rot'] = [-0.3 + 0.18 * S(ph + 2.4), 0, 0]
        p['upperarmR']['rot'] = [-1.3 + 0.08 * S(ph + 2.5), 0, -0.08]
        p['forearmR']['rot'] = [-0.2 + 0.1 * S(2 * ph + 1.0), 0.15 * S(hf + 0.7), 0]
        for s, sg in (('L', 1), ('R', -1)):
            leg(p, s, sg * S(ph) * 0.5, 0.1 + (0.8 if s == 'L' else 0.5) * max(0.0, -sg * c), 0.04)
        return plant(p)

    def idle(f):
        """Waiting: it sways on its feet with its mouth working, the head rolling on its neck, and now and then jerks round at a noise."""
        ph = 2 * math.pi * f / 48
        jerk = max(0.0, S(ph - 2.2)) ** 10
        p = stand()
        p['hips'].update(rot=[0.03, 0, 0.03 * S(ph)], pos=[0.025 * S(ph), 0, 0])
        p['torso']['rot'] = [0.18 + 0.03 * S(2 * ph + 0.5), 0.06 * S(ph + 1.0) - 0.1 * jerk, -0.07 * S(ph)]
        p['head']['rot'] = [-0.08 + 0.05 * S(2 * ph + 1.5) - 0.1 * jerk, 0.2 * S(ph + 2.0) - 0.45 * jerk, 0.2 + 0.08 * S(ph + 0.6) - 0.25 * jerk]
        p['jaw']['rot'][0] = 0.28 + 0.14 * S(ph + 0.8) + 0.3 * jerk
        p['upperarmL']['rot'] = [-1.2 + 0.07 * S(ph + 1.0) - 0.15 * jerk, 0, 0.12]
        p['forearmL']['rot'] = [-0.45 + 0.1 * S(2 * ph), 0, 0]
        p['upperarmR']['rot'] = [-1.3 + 0.05 * S(ph + 2.0), 0, -0.08]
        p['forearmR']['rot'] = [-0.25 + 0.06 * S(2 * ph + 1.0), 0.12 * S(ph + 0.7), 0]
        for s in 'LR':
            leg(p, s, -0.03, 0.07, 0.05, -0.035 * S(ph))
        return plant(p)

    def attack(f):
        """Hauls the club up and back over its shoulder, jaws gaping, then lunges and chops it down; the blow lands half-way through."""
        u = f / 24
        K = lambda *v: kf(u, tuple(zip((0, 0.28, 0.5, 0.62, 0.82, 1.0), v, ('s', 'out', 'in', 'out', 's', 's'))))
        p = stand()
        p['hips'].update(rot=[K(0.03, -0.04, 0.1, 0.14, 0.08, 0.03), K(0, -0.15, 0.12, 0.14, 0.05, 0), 0], pos=[0, 0, K(0, -0.04, 0.09, 0.1, 0.04, 0)])
        p['torso']['rot'] = [K(0.18, -0.12, 0.36, 0.5, 0.34, 0.18), K(0, -0.3, 0.22, 0.26, 0.1, 0), K(0, 0.06, -0.05, -0.05, 0, 0)]
        p['head']['rot'] = [K(-0.08, -0.25, -0.3, -0.4, -0.25, -0.08), K(0, 0.2, -0.1, -0.1, 0, 0), K(0.2, 0.1, 0.05, 0.08, 0.15, 0.2)]
        p['jaw']['rot'][0] = K(0.28, 0.8, 0.3, 0.12, 0.2, 0.28)
        leg(p, 'L', K(-0.03, 0.0, -0.5, -0.5, -0.25, -0.03), K(0.07, 0.1, 0.55, 0.6, 0.3, 0.07), 0.05)
        leg(p, 'R', K(-0.03, -0.05, -0.3, -0.3, -0.15, -0.03), K(0.07, 0.2, 0.4, 0.42, 0.25, 0.07), 0.05)
        p['upperarmR']['rot'] = [K(-1.3, -2.8, -1.0, -0.62, -1.05, -1.3), 0, K(-0.08, -0.3, -0.05, -0.02, -0.06, -0.08)]
        p['forearmR']['rot'] = [K(-0.25, -1.3, -0.02, 0.0, -0.2, -0.25), 0, 0]
        p['upperarmL']['rot'] = [K(-1.2, -0.85, -1.6, -1.55, -1.35, -1.2), 0, K(0.12, 0.35, 0.0, 0.0, 0.08, 0.12)]
        p['forearmL']['rot'] = [K(-0.45, -0.9, -0.15, -0.2, -0.4, -0.45), 0, 0]
        return plant(p)

    rig.author = lambda: (rig.clip('walk', 48, walk), rig.clip('attack', 24, attack), rig.clip('idle', 48, idle))
    return rig


# =============================================================================================== crawler
def crawler(lod):
    """What is left of a golfer, dragging itself along on long arms: a polo shirt torn open over the spine, one leg trailing limp and the
    other gone at the knee, one googly eye and one empty socket, a jaw that snaps and clawed, bandaged hands that slap the turf."""
    res = RES['crawler'][lod]
    T = lambda r: max(r, 0.72 * res)
    L1, L2 = 0.29, 0.27                                                                                     # upper arm and forearm
    YM, HJY, HJZ = -0.028, -0.01, 0.065                                                                     # the mouth line and the jaw hinge, in the head
    SH = (0.19, 0.03, 0.36)                                                                                 # left shoulder, in the chest
    rig = Rig('crawler', 1.0)
    J = rig.joint
    J('root', None)
    J('hips', 'root', (0, 0.11, -0.15))
    J('legL', 'hips', (0.085, -0.01, -0.2)); J('shinL', 'legL', (0, -0.01, -0.36)); J('legR', 'hips', (-0.085, -0.01, -0.2))
    J('chest', 'hips', (0, 0.03, 0.06))
    J('head', 'chest', (0, 0.05, 0.5)); J('jaw', 'head', (0, HJY, HJZ))
    for s, sx in (('L', 1), ('R', -1)):
        J(f'arm{s}', 'chest', (sx * SH[0], SH[1], SH[2])); J(f'forearm{s}', f'arm{s}', (0, -L1, 0)); J(f'hand{s}', f'forearm{s}', (0, -L2, 0))

    def edge(P, z0, amp, scale, seed):
        """A jagged boundary across the body (hems that run round a prone trunk or limb)."""
        return z0 + amp * (vnoise((P[0], P[1], P[2] * 0), scale, seed) - 0.5) * 2

    # ---- pelvis: the seat of the trousers and a wasted waist
    p = Sculpt('m_hips', 'hips', res, ((-0.2, -0.13, -0.32), (0.2, 0.14, 0.2)), seed=201)
    P = p.P
    pelvis = smin(ellipsoid(P, (0, 0.0, -0.1), (0.16, 0.1, 0.17)), ellipsoid(P, (0, 0.01, 0.06), (0.115, 0.08, 0.13)), 0.05)
    p.fill(pelvis, Z['skin'], jit=0.04)
    p.speckle(p.slot == Z['skin'], 0.25, slot=Z['skin_rot'])
    m = p.occ & (P[2] < 0.0)
    p.paint(m, slot=Z['pants'], jit=0.04)
    p.texture(m, 14, 0.1, 100)
    p.paint(p.occ & (P[2] >= 0.0) & (P[2] < 0.045), slot=Z['belt'])
    p.paint(p.occ & (P[2] >= 0.0) & (P[2] < 0.045), mul=np.where(np.sin(P[2] * 2 * math.pi / 0.03) > 0.3, 0.86, 1.0))
    p.paint(m & (np.abs(P[0]) < 0.008) & (P[1] > 0), slot=Z['pants_dark'])                                  # seam
    for sx in (-1, 1):                                                                                      # back pockets
        p.paint(m & (P[1] > 0) & (rbox(P, (sx * 0.075, 0.06, -0.13), (0.045, 0.08, 0.05)) < 0) & (rbox(P, (sx * 0.075, 0.06, -0.124), (0.035, 0.08, 0.044)) > 0), slot=Z['pants_dark'])
    p.speckle(p.slot == Z['pants'], 0.05, slot=Z['blood'])
    p.grain()
    rig.add(p)

    # ---- legs: the left one drags, the right one ends in a stump
    p = Sculpt('m_legL', 'legL', res, ((-0.12, -0.11, -0.43), (0.12, 0.11, 0.1)), seed=203)
    P = p.P
    p.fill(smin(capsule(P, (0, 0, 0.02), (0, -0.01, -0.36), 0.078, 0.054), sphere(P, (0, -0.01, -0.36), 0.052), 0.02), Z['skin'], jit=0.04)
    hem = edge(P, -0.25, 0.05, 9, 5)
    m = p.fill(np.where((capsule(P, (0, 0, 0.04), (0, -0.01, -0.33), 0.096, 0.082) < 0) & (P[2] > hem), -1.0, 1.0), Z['pants'], jit=0.04)
    p.texture(m, 14, 0.1, 100)
    p.paint(m & (P[2] < hem + 0.02), slot=Z['pants_dark'])
    p.paint(sphere(P, (0.03, 0.07, -0.13), 0.04), slot=Z['skin_rot'])                                       # a tear
    p.speckle(p.slot == Z['pants'], 0.05, slot=Z['blood'])
    p.speckle(p.slot == Z['skin'], 0.22, slot=Z['skin_rot'])
    p.grain()
    rig.add(p)

    p = Sculpt('m_shinL', 'shinL', res, ((-0.1, -0.1, -0.57), (0.1, 0.1, 0.07)), seed=204)
    P = p.P
    shin = smin(capsule(P, (0, 0, 0), (0, -0.02, -0.31), 0.05, 0.036), ellipsoid(P, (0, -0.02, -0.1), (0.052, 0.056, 0.1)), 0.03)
    p.fill(shin, Z['skin'], jit=0.05)
    p.speckle(p.slot == Z['skin'], 0.22, slot=Z['skin_rot'])
    p.paint(capsule(P, (0.0, 0.04, -0.07), (0.0, 0.03, -0.2), 0.024), slot=Z['skin_rot'])
    p.fill(capsule(P, (0.0, 0.04, -0.08), (0.0, 0.032, -0.19), T(0.011)), Z['bone'])
    boot = smin(rbox(P, (0, -0.015, -0.4), (0.058, 0.045, 0.11), 0.035), ellipsoid(P, (0, -0.02, -0.475), (0.06, 0.05, 0.075)), 0.04)
    p.fill(boot, Z['shoe'], jit=0.05)
    p.fill(rbox(P, (0, 0.036, -0.41), (0.06, 0.012, 0.125), 0.01), Z['sole'])                               # the sole turned up to the sky
    p.speckle(p.slot == Z['shoe'], 0.12, slot=Z['sole'], f=1.0)
    p.grain()
    rig.add(p)

    p = Sculpt('m_legR', 'legR', res, ((-0.12, -0.11, -0.33), (0.12, 0.11, 0.1)), seed=205)
    P = p.P
    p.fill(capsule(P, (0, 0, 0.02), (0, 0, -0.19), 0.078, 0.066), Z['skin_rot'], jit=0.05)
    hem = edge(P, -0.13, 0.05, 9, 9)
    m = p.fill(np.where((capsule(P, (0, 0, 0.04), (0, 0, -0.2), 0.096, 0.086) < 0) & (P[2] > hem), -1.0, 1.0), Z['pants'], jit=0.04)
    p.texture(m, 14, 0.1, 100)
    p.paint(m & (P[2] < hem + 0.02), slot=Z['pants_dark'])
    p.paint(p.occ & ~m & (P[2] < -0.17), slot=Z['blood'], jit=0.06)                                         # the raw end
    p.fill(capsule(P, (0, 0.005, -0.15), (0.01, 0.02, -0.285), T(0.02), T(0.016)), Z['bone'])               # ...and the thigh bone
    p.paint((P[2] < -0.27) & (p.slot == Z['bone']), f=0.8)
    if lod < 2:                                                                                             # strips of flesh
        for a, b in (((0.035, -0.02, -0.19), (0.05, -0.06, -0.27)), ((-0.04, 0.0, -0.19), (-0.055, -0.05, -0.25))):
            p.fill(capsule(P, a, b, T(0.011), T(0.008)), Z['blood'], jit=0.06)
    p.speckle(p.slot == Z['pants'], 0.12, slot=Z['blood'])
    p.grain()
    rig.add(p)

    # ---- chest: a polo shirt over a rack of ribs, torn open down the back
    p = Sculpt('m_chest', 'chest', res, ((-0.3, -0.17, -0.08), (0.3, 0.19, 0.56)), seed=206)
    P = p.P
    body = smin(ellipsoid(P, (0, 0.0, 0.27), (0.185, 0.125, 0.2)), ellipsoid(P, (0, 0.0, 0.05), (0.125, 0.085, 0.14)), 0.06)
    body = smin(body, capsule(P, (-SH[0], SH[1], SH[2]), (SH[0], SH[1], SH[2]), 0.075), 0.05)
    for sx in (-1, 1):                                                                                      # shoulder blades standing out
        body = smin(body, ellipsoid(P, (sx * 0.095, 0.1, 0.27), (0.06, 0.035, 0.085)), 0.025)
    body = smin(body, capsule(P, (0, 0.085, 0.04), (0, 0.125, 0.4), 0.024), 0.03)                           # the spine, a ridge
    p.fill(body, Z['skin'], jit=0.04)
    p.speckle(p.slot == Z['skin'], 0.25, slot=Z['skin_rot'])
    shirt = p.occ & (P[2] > edge(P, 0.12, 0.05, 8, 3))
    p.paint(shirt, slot=Z['shirt'], jit=0.03)
    p.texture(shirt, 11, 0.07, 100)
    p.paint(shirt & (P[1] > 0) & (np.abs(P[0]) > 0.04), mul=np.where(np.sin(P[2] * 2 * math.pi / 0.05 + 4 * np.abs(P[0])) > 0.55, 0.88, 1.0))   # ribs under the cloth
    skin_s = body > -1.6 * res
    torn = (ellipsoid(P, (0, 0.12, 0.23), (0.05, 0.09, 0.15)) < 0) & p.occ                                  # torn open down the back
    p.paint(torn, slot=Z['skin_rot'], jit=0.05)
    p.paint(torn & skin_s & (np.abs(P[0]) < 0.019) & (np.sin(P[2] * 2 * math.pi / 0.048) > -0.1), slot=Z['bone'])
    flank = (ellipsoid(P, (0.15, 0.06, 0.2), (0.07, 0.075, 0.085)) < 0) & p.occ                             # ...and at the flank, to the ribs
    p.paint(flank, slot=Z['skin_rot'], jit=0.05)
    p.paint(flank & skin_s & (np.sin((P[2] - 0.35 * P[1]) * 2 * math.pi / 0.046) > 0.25), slot=Z['bone'])
    p.speckle(p.slot == Z['shirt'], 0.07, slot=Z['blood'])
    p.paint(ellipsoid(P, (-0.11, 0.09, 0.33), (0.07, 0.06, 0.06)), slot=Z['blood'], jit=0.05)               # a stain at the shoulder
    p.paint((capsule(P, (0, 0.03, 0.4), (0, 0.05, 0.47), 0.085) < 0) & (P[2] > 0.425), slot=Z['shirt_dark'])   # collar
    p.fill(capsule(P, (0, 0.03, 0.4), (0, 0.065, 0.52), 0.05, 0.047), Z['skin'], jit=0.04)                  # neck
    p.paint((np.abs(P[2] - 0.485) < 0.007) & (P[2] > 0.45), slot=Z['skin_rot'])
    p.grain()
    rig.add(p)

    # ---- head: one googly eye, one empty socket, patchy hair, the mouth hanging open
    def skull(P):
        sk = smin(ellipsoid(P, (0, 0.07, 0.06), (0.105, 0.112, 0.112)), ellipsoid(P, (0, 0.0, 0.105), (0.082, 0.07, 0.082)), 0.05)
        return smin(sk, ellipsoid(P, (0, -0.03, 0.125), (0.058, 0.04, 0.058)), 0.03)

    def lips(P):
        return ellipsoid(P, (0, YM, 0.173), (0.066, 0.024, 0.05)) < 0

    p = Sculpt('m_head', 'head', res, ((-0.17, -0.12, -0.09), (0.17, 0.24, 0.26)), seed=207)
    P = p.P
    sk = skull(P)
    head = union(sk, ellipsoid(P, (0, 0.028, 0.183), (0.02, 0.03, 0.02)),
                 ellipsoid(P, (0.107, 0.05, 0.057), (0.014, 0.04, 0.03)), ellipsoid(P, (-0.107, 0.05, 0.057), (0.014, 0.04, 0.03)))
    p.fill(np.where((P[1] < YM) & (P[2] > 0.085), 1.0, head), Z['skin'], jit=0.04)                         # the lower jaw is its own part
    p.speckle(vnoise(P, 18, 100) > 0.66, 0.8, slot=Z['skin_rot'])
    hair = (ellipsoid(P, (0, 0.075, 0.055), (0.117, 0.123, 0.123)) < 0) & (P[1] > 0.1) & (P[2] < 0.15) & (vnoise(P, 9, 4) > 0.3)
    p.fill(np.where(hair, -1.0, 1.0), Z['hair'], jit=0.07)                                                  # what hair is left
    p.texture(p.slot == Z['hair'], 22, 0.16, 7)
    side = (ellipsoid(P, (0, 0.07, 0.06), (0.113, 0.12, 0.12)) < 0) & ((np.abs(P[0]) > 0.085) | (P[2] < 0.03)) & (P[1] > 0.02) & (P[1] < 0.11) & (vnoise(P, 9, 4) > 0.25)
    p.fill(np.where(side, -1.0, 1.0), Z['hair_dark'], jit=0.08)
    p.paint(sphere(P, (0.055, 0.165, 0.03), 0.05), slot=Z['blood'], jit=0.05)                               # scalped to the bone
    p.paint(sphere(P, (0.055, 0.17, 0.03), 0.034), slot=Z['bone'], jit=0.04)
    c = (0.05, 0.085, 0.165)                                                                                # the left eye, bulging
    p.paint(ellipsoid(P, (c[0], c[1] - 0.02, c[2]), (0.052, 0.06, 0.035)), slot=Z['skin_rot'])
    p.fill(ellipsoid(P, c, (0.04, 0.052, 0.025)), Z['eye_white'])
    p.fill(sphere(P, (c[0] - 0.008, c[1] - 0.012, c[2] + 0.021), 0.0175), Z['pupil'])
    p.paint(ellipsoid(P, (-0.05, 0.068, 0.165), (0.045, 0.05, 0.04)), slot=Z['skin_rot'])                   # the right one, gone
    p.carve(ellipsoid(P, (-0.05, 0.078, 0.172), (0.026, 0.03, 0.022)))
    p.paint(ellipsoid(P, (-0.05, 0.078, 0.16), (0.034, 0.038, 0.03)), slot=Z['mouth_dark'])
    p.paint(capsule(P, (-0.052, 0.045, 0.165), (-0.06, -0.01, 0.16), 0.011), slot=Z['blood'])
    p.paint(capsule(P, (-0.095, 0.125, 0.15), (0.095, 0.125, 0.15), 0.012), mul=0.9)                        # brow shadow
    p.paint(lips(P), slot=Z['mouth'])
    p.paint((sk < -1.2 * res) & (P[1] < YM + 2 * res) & (P[2] > 0.085 - 2 * res), slot=Z['mouth_dark'])
    for tx in (-0.03, -0.01, 0.012, 0.032):
        p.fill(rbox(P, (tx, YM - 0.005, 0.173), (0.0085, 0.0095, 0.006), 0.003), Z['tooth'])
    p.grain(0.03)
    rig.add(p)

    p = Sculpt('m_jaw', 'jaw', res, ((-0.11, -0.12, 0.0), (0.11, 0.03, 0.19)), seed=208)
    P = p.P
    Ph = (P[0], P[1] + HJY, P[2] + HJZ)                                                                     # the same skull, seen from the hinge
    sk = skull(Ph)
    p.fill(np.maximum(np.maximum(sk, Ph[1] - YM), 0.085 - Ph[2]), Z['skin'], jit=0.04)
    p.speckle(vnoise(Ph, 18, 100) > 0.66, 0.8, slot=Z['skin_rot'])
    p.paint(lips(Ph), slot=Z['mouth'])
    p.paint((sk < -1.2 * res) & (Ph[1] > YM - 2 * res), slot=Z['mouth_dark'])
    p.fill(smin(ellipsoid(Ph, (0, YM, 0.135), (0.03, 0.012, 0.04)), capsule(Ph, (0.005, YM - 0.004, 0.16), (0.02, YM - 0.05, 0.205), T(0.02), T(0.014)), 0.015), Z['mouth'], f=0.85)   # the tongue, lolling
    for tx in (-0.022, 0.002, 0.026):
        p.fill(rbox(Ph, (tx, YM + 0.006, 0.171), (0.0085, 0.009, 0.006), 0.003), Z['tooth'])
    p.grain(0.03)
    rig.add(p)

    # ---- arms: long and wasted, with bandaged, clawed hands made to lie flat on the ground
    for i, (s, sx) in enumerate((('L', 1), ('R', -1))):
        sd = 210 + i
        p = Sculpt(f'm_arm{s}', f'arm{s}', res, ((-0.12, -L1 - 0.06, -0.12), (0.12, 0.1, 0.12)), seed=sd)
        P = p.P
        up = smin(capsule(P, (0, 0, 0), (0, -L1, 0), 0.055, 0.042), sphere(P, (0, 0, 0), 0.064), 0.03)
        p.fill(smin(up, sphere(P, (0, -L1, 0), 0.045), 0.02), Z['skin'], jit=0.04)
        cuff = ragged(P, -0.13, 0.03, 10, sd)
        m = p.fill(np.where((capsule(P, (0, 0.025, 0), (0, -0.16, 0), 0.072, 0.064) < 0) & (P[1] > cuff), -1.0, 1.0), Z['shirt'], jit=0.03)
        p.texture(m, 12, 0.06, sd)
        p.paint(m & (P[1] < cuff + 0.02), slot=Z['shirt_dark'])
        p.speckle(p.slot == Z['shirt'], 0.07, slot=Z['blood'])
        p.speckle(p.slot == Z['skin'], 0.22, slot=Z['skin_rot'])
        if s == 'R':                                                                                        # where it was bitten
            p.paint(sphere(P, (-0.03, -0.21, 0.03), 0.036), slot=Z['skin_rot'])
            p.paint(sphere(P, (-0.03, -0.21, 0.03), 0.022), slot=Z['blood'], jit=0.05)
        p.fill(sphere(P, (0, -L1, -0.03), T(0.022)), Z['bone'])                                             # the point of the elbow, through the skin
        p.grain()
        rig.add(p)

        p = Sculpt(f'm_forearm{s}', f'forearm{s}', res, ((-0.1, -L2 - 0.07, -0.1), (0.1, 0.08, 0.1)), seed=sd + 5)
        P = p.P
        p.fill(smin(capsule(P, (0, 0, 0), (0, -L2, 0), 0.045, 0.034), sphere(P, (0, 0, 0), 0.045), 0.02), Z['skin'], jit=0.04)
        p.speckle(p.slot == Z['skin'], 0.22, slot=Z['skin_rot'])
        if s == 'L':
            p.paint(capsule(P, (0.0, -0.07, 0.037), (0.0, -0.16, 0.034), 0.022), slot=Z['skin_rot'])
            p.fill(capsule(P, (0.0, -0.08, 0.037), (0.0, -0.15, 0.036), T(0.011)), Z['bone'])
        p.fill(smin(capsule(P, (0, -0.19, 0), (0, -L2, 0), 0.05, 0.046), sphere(P, (0, -L2, 0), 0.047), 0.01), Z['bandage'], jit=0.03)
        p.paint((p.slot == Z['bandage']) & (np.sin((P[1] + 0.5 * P[2]) * 150) > 0.2), f=0.8)
        p.grain()
        rig.add(p)

        p = Sculpt(f'm_hand{s}', f'hand{s}', res, ((-0.12, -0.07, -0.06), (0.12, 0.06, 0.22)), seed=sd + 8)
        P = p.P
        xs = (-0.036, -0.012, 0.012, 0.036)
        hand = smin(sphere(P, (0, 0, 0), 0.045), rbox(P, (0, -0.004, 0.06), (0.048, 0.022, 0.05), 0.018), 0.02)
        hand = smin(hand, union(*[capsule(P, (x, -0.004, 0.095), (x * 1.7, -0.016, 0.168), T(0.0135), T(0.011)) for x in xs]), 0.012)
        hand = smin(hand, capsule(P, (-sx * 0.04, -0.004, 0.03), (-sx * 0.092, -0.016, 0.075), T(0.015), T(0.012)), 0.012)   # thumb
        p.fill(hand, Z['bandage'], jit=0.04)
        p.paint(np.sin((P[2] + 0.5 * P[0]) * 150) > 0.2, f=0.8)
        p.paint(p.occ & ((P[2] > 0.125) | (-sx * P[0] > 0.07)), slot=Z['skin'], jit=0.05)                   # bare finger ends
        for x in xs:
            p.fill(capsule(P, (x * 1.7, -0.016, 0.168), (x * 1.78, -0.04, 0.19), T(0.0105), T(0.006)), Z['claw'])
        p.fill(capsule(P, (-sx * 0.092, -0.016, 0.075), (-sx * 0.104, -0.04, 0.09), T(0.0105), T(0.006)), Z['claw'])
        p.grain()
        rig.add(p)

    # ---- clips: the wrists are put where they belong on the ground (or in the air) and the arms are solved to reach them
    def rx(a):
        c, s = math.cos(a), math.sin(a)
        return np.array(((1, 0, 0), (0, c, -s), (0, s, c)))

    def ry(a):
        c, s = math.cos(a), math.sin(a)
        return np.array(((c, 0, s), (0, 1, 0), (-s, 0, c)))

    def rz(a):
        c, s = math.cos(a), math.sin(a)
        return np.array(((c, -s, 0), (s, c, 0), (0, 0, 1)))

    def mat(r):
        return rx(r[0]) @ ry(r[1]) @ rz(r[2])

    def eul(m):
        y = math.asin(max(-1.0, min(1.0, m[0, 2])))
        if abs(m[0, 2]) < 0.99999:
            return [math.atan2(-m[1, 2], m[2, 2]), y, math.atan2(-m[0, 1], m[0, 0])]
        return [math.atan2(m[2, 1], m[1, 1]), y, 0.0]

    HIPS, CHEST = np.array((0, 0.11, -0.15)), np.array((0, 0.03, 0.06))
    WX, WY = 0.27, 0.036                                                                                    # a planted wrist: out to the side, and its height

    def solve(hips_rot, hips_pos, chest_rot, head, jaw, hands, legs):
        """A pose from: hips and chest rotations (local), the head's rotation in creature space, the jaw angle, and for each hand
        (wrist position, hand rotation), both in creature space. The elbows are kept out and up, like a spider's knees."""
        Rh = mat(hips_rot)
        Rc = Rh @ mat(chest_rot)
        pc = HIPS + np.array(hips_pos) + Rh @ CHEST
        p = {'hips': {'rot': list(hips_rot), 'pos': list(hips_pos)}, 'chest': {'rot': list(chest_rot)},
             'head': {'rot': eul(Rc.T @ mat(head))}, 'jaw': {'rot': [jaw, 0, 0]}}
        for s, sx in (('L', 1), ('R', -1)):
            w, hr = hands[s]
            sh = pc + Rc @ np.array((sx * SH[0], SH[1], SH[2]))
            v = np.array(w, float) - sh
            d = float(np.linalg.norm(v))
            n = v / d
            d = min(max(d, abs(L1 - L2) + 0.02), L1 + L2 - 0.004)
            a = (L1 * L1 - L2 * L2 + d * d) / (2 * d)
            pole = np.array((sx * 1.0, 0.75, -0.35))
            pole = pole - n * (pole @ n)
            el = sh + n * a + pole / np.linalg.norm(pole) * math.sqrt(max(0.0, L1 * L1 - a * a))            # the elbow
            y = (sh - el) / L1
            f = (sh + n * d - el) / L2
            z = f - y * (f @ y)
            z /= np.linalg.norm(z)
            Ru = np.stack((np.cross(y, z), y, z), 1)
            flex = math.atan2(-(f @ z), -(f @ y))
            p[f'arm{s}'] = {'rot': eul(Rc.T @ Ru)}
            p[f'forearm{s}'] = {'rot': [flex, 0, 0]}
            p[f'hand{s}'] = {'rot': eul((Ru @ rx(flex)).T @ mat(hr))}
        p.update(legs)
        return p

    STRIDE, ZF = 1.07, 0.70                                                                                 # ground covered per cycle (src/undead.js cyc), and how far ahead a hand lands

    def reach(t, sx):
        """The wrist of a crawling arm at cycle time t: slapped down ahead, carried back with the ground for half the cycle, then
        peeled off (fingers last) and swung forward again."""
        t %= 1.0
        if t < 0.5:
            return (sx * WX, WY, ZF - STRIDE * t), (0.0, -sx * 0.3, 0.0)
        s = (t - 0.5) / 0.5
        lift = math.sin(math.pi * s)
        return (sx * (WX + 0.05 * lift), WY + 0.17 * lift ** 0.8, ZF - STRIDE * 0.5 * (1 - s * s * (3 - 2 * s))), (lift * (0.9 - 1.6 * s), -sx * 0.3, 0.0)

    def crawl(f):
        t = f / 24
        a = 2 * math.pi * t
        c, s = math.cos(a), math.sin(a)
        hy = 0.16 * c                                                                                       # the hips swing like a lizard's, against the shoulders
        legs = {'legL': {'rot': [0.03 + 0.05 * max(0.0, S(a + 1.0)), -0.8 * hy + 0.12 * S(a - 1.2), -0.07 * s]},
                'shinL': {'rot': [0, 0.15 * S(a - 2.0), 0]},
                'legR': {'rot': [0.14 + 0.12 * S(2 * a + 0.5), -0.8 * hy, -0.07 * s]}}
        return solve((0, hy, 0.07 * s), (0.015 * s, 0, -0.03 * math.cos(2 * a - 0.8)),
                     (-0.3 - 0.05 * math.cos(2 * a - 0.5), -0.38 * c, -0.19 * s),
                     (-0.12 + 0.05 * S(2 * a + 1.0), -0.1 * c, 0.1 * S(a + 0.5)), 0.3 + 0.22 * S(2 * a + 2.0),
                     {'L': reach(t, 1), 'R': reach(t + 0.5, -1)}, legs)

    def idle(f):
        a = 2 * math.pi * f / 48
        q = (a - 1.9) / math.pi                                                                             # once a loop the right hand claws at the turf
        up = math.sin(math.pi * min(1.0, q / 0.6)) if 0 < q < 1 else 0.0
        fwd = math.sin(math.pi * q) if 0 < q < 1 else 0.0
        hands = {'L': ((WX, WY, 0.52), (0, -0.3, 0)), 'R': ((-WX, WY + 0.11 * up, 0.44 + 0.16 * fwd), (0.5 * up, 0.3, 0))}
        legs = {'legL': {'rot': [0.03, -0.04 * S(a) + 0.05 * S(a - 1.0), 0]}, 'shinL': {'rot': [0, 0.05 * S(a - 2.0), 0]},
                'legR': {'rot': [0.1 + 0.12 * max(0.0, S(3 * a)) ** 2, -0.04 * S(a), 0]}}
        return solve((0, 0.04 * S(a), 0.02 * S(a + 1.0)), (0, 0, 0), (-0.34 + 0.03 * S(2 * a), 0.08 * S(a + 0.5) - 0.06 * fwd, 0.03 * S(a)),
                     (-0.1 + 0.05 * S(2 * a + 1.0), 0.4 * S(a), 0.15 * S(a + 0.8)), 0.3 + 0.15 * S(2 * a + 0.8), hands, legs)

    def attack(f):
        u = f / 24
        K = lambda *v: kf(u, tuple(zip((0, 0.28, 0.5, 0.62, 0.82, 1.0), v, ('s', 'out', 'in', 'out', 's', 's'))))
        hands = {'L': ((WX - 0.03, WY, 0.52), (0, -0.3, 0)),                                                # it rears up on the left hand...
                 'R': ((K(-0.27, -0.42, -0.06, 0.1, -0.2, -0.27), K(WY, 0.72, 0.2, 0.05, 0.05, WY), K(0.44, 0.2, 0.86, 0.72, 0.5, 0.44)),
                       (K(0, -1.0, 0.6, 0.3, 0, 0), 0.3, 0))}                                               # ...and rakes down with the right
        legs = {'legL': {'rot': [K(0.03, 0.0, 0.08, 0.06, 0.03, 0.03), 0, 0]}, 'shinL': {'rot': [0, 0, 0]},
                'legR': {'rot': [K(0.1, 0.35, 0.05, 0.05, 0.1, 0.1), 0, 0]}}
        return solve((0, K(0, -0.08, 0.08, 0.1, 0.03, 0), 0), (0, 0, K(0, -0.05, 0.13, 0.15, 0.06, 0)),
                     (K(-0.34, -0.85, -0.3, -0.22, -0.3, -0.34), K(0.04, -0.3, 0.3, 0.35, 0.12, 0.04), K(0, -0.2, 0.1, 0.12, 0.03, 0)),
                     (K(-0.1, -0.5, -0.15, 0.05, -0.05, -0.1), 0, K(0.1, 0.2, -0.1, -0.1, 0.05, 0.1)), K(0.3, 0.95, 0.5, 0.05, 0.2, 0.3), hands, legs)

    rig.author = lambda: (rig.clip('walk', 24, crawl), rig.clip('attack', 24, attack), rig.clip('idle', 48, idle))
    return rig


# =============================================================================================== hellhound
def hound(lod):
    """A gaunt black dog: deep chest, tucked belly, a spine that flexes at the loin, two-part legs, a jaw that opens, fire down its back."""
    res = RES['hound'][lod]
    T = lambda r: max(r, 0.72 * res)                                          # a limb never gets thinner than a voxel at the coarse levels
    rig = Rig('hound', 1.0)
    J = rig.joint
    J('root', None)
    J('body', 'root', (0, 0.58, 0.12))
    J('hips', 'body', (0, 0.02, -0.24))
    J('neck', 'body', (0, 0.10, 0.28))
    J('head', 'neck', (0, 0.22, 0.18))
    J('jaw', 'head', (0, -0.035, 0.03))
    J('tail', 'hips', (0, 0.08, -0.35))
    J('tail2', 'tail', (0, -0.04, -0.22))
    for s, sx in (('L', 1), ('R', -1)):
        J(f'legF{s}', 'body', (sx * 0.125, -0.02, 0.18)); J(f'pawF{s}', f'legF{s}', (0, -0.2, -0.05))
        J(f'legB{s}', 'hips', (sx * 0.115, -0.02, -0.24)); J(f'pawB{s}', f'legB{s}', (0, -0.22, 0.10))

    def coat(p, seed):
        p.texture(p.occ, 16, 0.16, seed)
        p.speckle(p.slot == Z['fur'], 0.12, slot=Z['fur_dark'])
        p.speckle((p.slot == Z['fur']) | (p.slot == Z['fur_dark']), 0.05, slot=Z['skin_rot'])
        p.grain()

    # ---- chest: deep ribcage, shoulders, withers; one flank torn open to the ribs, the other veined with fire
    p = Sculpt('m_body', 'body', res, ((-0.27, -0.27, -0.42), (0.27, 0.38, 0.42)), seed=301)
    P = p.P
    body = smin(ellipsoid(P, (0, -0.02, 0.12), (0.155, 0.205, 0.25)),
                union(ellipsoid(P, (0.115, 0.03, 0.2), (0.075, 0.15, 0.11)), ellipsoid(P, (-0.115, 0.03, 0.2), (0.075, 0.15, 0.11))), 0.04)
    body = smin(body, ellipsoid(P, (0, 0.15, 0.14), (0.08, 0.07, 0.14)), 0.05)
    body = smin(body, capsule(P, (0, 0.0, 0.0), (0, 0.02, -0.28), 0.14, 0.11), 0.06)
    body = smin(body, sphere(P, (0, 0.02, -0.24), 0.125), 0.03)                                             # the loin turns about this ball
    p.fill(body, Z['fur'], jit=0.08)
    p.paint(P[1] < -0.11, slot=Z['fur_dark'])
    p.paint(ellipsoid(P, (0.15, -0.03, 0.08), (0.075, 0.125, 0.145)), slot=Z['skin_rot'], f=0.85, jit=0.08)   # the wound
    inner = ellipsoid(P, (0.15, -0.03, 0.08), (0.06, 0.105, 0.125)) < 0
    rib = np.abs(((P[2] - 0.08) + 0.35 * (P[1] + 0.03)) % 0.058 - 0.029) < max(0.0095, 0.5 * res)
    p.paint(inner & rib, slot=Z['bone'], f=1.0)
    if lod < 2:
        p.carve(np.where(inner & ~rib & (body > -1.2 * res), -1.0, 1.0))                                    # the ribs stand proud of the flesh
    cracks(p, body, (P[0] < -0.02) & (P[1] > -0.13) & (vnoise(P, 4, 7) > 0.42), 7, 11)
    for i, z in enumerate((0.3, 0.22, 0.13, 0.04, -0.06, -0.16)):                                           # the burning spine
        y, h = top_y(p, 0.0, z) - 0.02, (0.085, 0.12, 0.1, 0.075, 0.09, 0.07)[i]
        flame(p, (0, y, z), (0, y + h, z - 0.45 * h), 0.026)
    coat(p, 1)
    rig.add(p)

    # ---- loin and haunches
    p = Sculpt('m_hips', 'hips', res, ((-0.24, -0.22, -0.44), (0.24, 0.3, 0.2)), seed=304)
    P = p.P
    hips = smin(capsule(P, (0, 0.0, 0.08), (0, 0.0, -0.2), 0.11, 0.12), ellipsoid(P, (0, -0.01, -0.22), (0.135, 0.15, 0.17)), 0.05)
    hips = smin(hips, union(ellipsoid(P, (0.1, -0.03, -0.22), (0.07, 0.13, 0.12)), ellipsoid(P, (-0.1, -0.03, -0.22), (0.07, 0.13, 0.12))), 0.04)
    hips = smin(hips, sphere(P, (0, 0, 0), 0.125), 0.03)
    p.fill(hips, Z['fur'], jit=0.08)
    p.paint(P[1] < -0.08, slot=Z['fur_dark'])
    cracks(p, hips, (P[0] > 0.02) & (P[1] > -0.1) & (vnoise(P, 4, 9) > 0.45), 7, 13)
    for i, z in enumerate((-0.04, -0.14, -0.24)):
        y, h = top_y(p, 0.0, z) - 0.02, (0.07, 0.085, 0.06)[i]
        flame(p, (0, y, z), (0, y + h, z - 0.45 * h), 0.024)
    coat(p, 2)
    rig.add(p)

    # ---- neck, with a mane of fire
    p = Sculpt('m_neck', 'neck', res, ((-0.16, -0.16, -0.22), (0.16, 0.42, 0.3)), seed=305)
    P = p.P
    neck = smin(capsule(P, (0, -0.04, -0.05), (0, 0.21, 0.17), 0.115, 0.078), sphere(P, (0, 0.22, 0.18), 0.08), 0.03)
    p.fill(smin(neck, sphere(P, (0, 0, 0), 0.11), 0.03), Z['fur'], jit=0.08)
    p.paint(capsule(P, (0, -0.1, 0.06), (0, 0.14, 0.24), 0.07), slot=Z['fur_dark'])                         # throat
    for t, h in ((0.2, 0.1), (0.5, 0.115), (0.8, 0.085)):
        r = 0.115 - 0.037 * t - 0.02
        a = (0, 0.22 * t + 0.634 * r, 0.18 * t - 0.775 * r)
        flame(p, a, (0, a[1] + 0.8 * h, a[2] - 0.6 * h), 0.026)
    coat(p, 3)
    rig.add(p)

    # ---- head: heavy brow, long snout, fangs, burning eyes
    p = Sculpt('m_head', 'head', res, ((-0.15, -0.12, -0.14), (0.15, 0.26, 0.34)), seed=302)
    P = p.P
    head = smin(ellipsoid(P, (0, 0.03, 0.02), (0.085, 0.08, 0.10)), capsule(P, (0, 0.0, 0.08), (0, -0.022, 0.27), 0.058, 0.036), 0.04)
    head = smin(head, capsule(P, (-0.055, 0.075, 0.085), (0.055, 0.075, 0.085), 0.024), 0.02)               # brow
    head = smin(head, union(ellipsoid(P, (0.052, -0.02, 0.05), (0.036, 0.045, 0.06)), ellipsoid(P, (-0.052, -0.02, 0.05), (0.036, 0.045, 0.06))), 0.03)
    p.fill(head, Z['fur'], jit=0.08)
    p.carve(np.where((P[1] < -0.045) & (P[2] > 0.075), -1.0, 1.0))                                          # a flat palate
    p.paint((P[1] < -0.045 + 1.5 * res) & (P[2] > 0.075), slot=Z['mouth_dark'])
    p.paint((np.sin(P[2] * 135) > 0.45) & (P[2] > 0.11) & (P[2] < 0.24) & (P[1] > 0.0), mul=0.72)           # the snarl wrinkles the muzzle
    p.fill(ellipsoid(P, (0, -0.005, 0.3), (0.024, 0.02, 0.02)), Z['dark'])
    tooth = lambda a, b, r: p.fill(capsule(P, a, b, r, 0.003), Z['tooth'], f=1.05)
    for sx in (-1, 1):
        for z in (0.11, 0.14, 0.17, 0.2):
            tooth((sx * 0.031, -0.04, z), (sx * 0.031, -0.064, z), 0.0075)
        tooth((sx * 0.027, -0.04, 0.25), (sx * 0.029, -0.09, 0.256), 0.0105)                                # fangs
        ear = capsule(P, (sx * 0.06, 0.08, -0.03), (sx * 0.092, 0.2, -0.085), 0.034, T(0.007))
        p.fill(ear, Z['fur_dark'], jit=0.08)
        p.paint(capsule(P, (sx * 0.06, 0.09, -0.012), (sx * 0.088, 0.18, -0.066), 0.02, 0.004), slot=Z['skin_rot'])
        p.paint(sphere(P, (sx * 0.056, 0.042, 0.1), 0.03), slot=Z['dark'])
        p.fill(sphere(P, (sx * 0.056, 0.042, 0.102), max(0.017, 0.7 * res)), Z['eye'], glow=1.0)
    for x in (-0.012, 0.0, 0.012):
        tooth((x, -0.04, 0.287), (x, -0.058, 0.29), 0.006)
    p.carve(sphere(P, (0.1, 0.17, -0.06), 0.022))                                                           # a torn ear
    p.fill(sphere(P, (0, -0.05, 0.075), 0.026), Z['ember'], glow=0.9)                                       # fire in the throat
    p.speckle(p.slot == Z['fur'], 0.08, slot=Z['skin_rot'])
    p.grain()
    rig.add(p)

    p = Sculpt('m_jaw', 'jaw', res, ((-0.07, -0.09, -0.06), (0.07, 0.06, 0.28)), seed=306)
    P = p.P
    p.fill(capsule(P, (0, -0.03, -0.01), (0, -0.024, 0.225), 0.04, 0.024), Z['fur_dark'], jit=0.08)
    p.carve(np.where(P[1] > -0.012, -1.0, 1.0))
    p.paint(P[1] > -0.012 - 1.5 * res, slot=Z['mouth_dark'])
    p.fill(ellipsoid(P, (0, -0.012, 0.11), (0.017, 0.01, 0.085)), Z['mouth'])                               # tongue
    for sx in (-1, 1):
        for z in (0.1, 0.13, 0.16, 0.19):
            p.fill(capsule(P, (sx * 0.021, -0.016, z), (sx * 0.021, 0.006, z), 0.007, 0.003), Z['tooth'], f=1.05)
        p.fill(capsule(P, (sx * 0.014, -0.016, 0.236), (sx * 0.015, 0.03, 0.24), 0.009, 0.003), Z['tooth'], f=1.05)
    p.grain()
    rig.add(p)

    # ---- tail in two lengths, burning at the tip
    p = Sculpt('m_tail', 'tail', res, ((-0.07, -0.11, -0.28), (0.07, 0.07, 0.08)), seed=303)
    p.fill(capsule(p.P, (0, 0, 0.03), (0, -0.04, -0.22), T(0.036), T(0.026)), Z['fur_dark'], jit=0.08)
    p.grain()
    rig.add(p)
    p = Sculpt('m_tail2', 'tail2', res, ((-0.07, -0.07, -0.36), (0.07, 0.09, 0.06)), seed=307)
    p.fill(capsule(p.P, (0, 0, 0.02), (0, 0.0, -0.22), T(0.026), T(0.014)), Z['fur_dark'], jit=0.08)
    p.fill(sphere(p.P, (0, 0.004, -0.235), T(0.03)), Z['ember'], glow=1.0, f=1.15)
    flame(p, (0, 0.005, -0.24), (0, 0.035, -0.32), 0.024)
    p.grain()
    rig.add(p)

    # ---- legs: a muscled upper part and a thin lower part ending in a clawed paw
    def paw(p, z):
        P = p.P
        for x in (-0.024, 0.0, 0.024):
            p.fill(capsule(P, (x, -0.345, z + 0.045), (x * 1.3, -0.36, z + 0.09), max(0.009, 0.5 * res), 0.003), Z['bone'])

    for i, (s, sx) in enumerate((('L', 1), ('R', -1))):
        p = Sculpt(f'm_legF{s}', f'legF{s}', res, ((-0.1, -0.28, -0.15), (0.1, 0.13, 0.11)), seed=310 + i)
        P = p.P
        up = smin(capsule(P, (0, 0.03, 0.0), (0, -0.2, -0.05), 0.07, T(0.046)), ellipsoid(P, (sx * 0.015, -0.03, 0.0), (0.06, 0.1, 0.085)), 0.03)
        p.fill(smin(up, sphere(P, (0, -0.2, -0.05), T(0.046)), 0.02), Z['fur'], jit=0.08)
        coat(p, 4 + i)
        rig.add(p)
        p = Sculpt(f'm_pawF{s}', f'pawF{s}', res, ((-0.08, -0.38, -0.08), (0.08, 0.06, 0.2)), seed=320 + i)
        P = p.P
        fore = smin(capsule(P, (0, 0, 0), (0, -0.25, 0.04), T(0.042), T(0.028)), capsule(P, (0, -0.25, 0.04), (0, -0.32, 0.05), T(0.028), T(0.03)), 0.015)
        p.fill(smin(fore, ellipsoid(P, (0, -0.336, 0.085), (0.044, 0.028, 0.066)), 0.02), Z['fur_dark'], jit=0.08)
        paw(p, 0.085)
        coat(p, 6 + i)
        rig.add(p)
        p = Sculpt(f'm_legB{s}', f'legB{s}', res, ((-0.12, -0.3, -0.14), (0.12, 0.14, 0.2)), seed=330 + i)
        P = p.P
        th = smin(capsule(P, (0, 0.02, 0.0), (0, -0.22, 0.10), 0.085, T(0.05)), ellipsoid(P, (sx * 0.01, -0.07, 0.02), (0.065, 0.15, 0.105)), 0.03)
        p.fill(smin(th, sphere(P, (0, -0.22, 0.10), T(0.05)), 0.02), Z['fur'], jit=0.08)
        coat(p, 8 + i)
        rig.add(p)
        p = Sculpt(f'm_pawB{s}', f'pawB{s}', res, ((-0.08, -0.38, -0.24), (0.08, 0.07, 0.08)), seed=340 + i)
        P = p.P
        low = smin(capsule(P, (0, 0, 0), (0, -0.17, -0.15), T(0.046), T(0.028)), capsule(P, (0, -0.17, -0.15), (0, -0.325, -0.13), T(0.028), T(0.028)), 0.015)
        low = smin(low, sphere(P, (0, -0.17, -0.158), 0.034), 0.015)                                         # hock
        p.fill(smin(low, ellipsoid(P, (0, -0.336, -0.09), (0.044, 0.028, 0.066)), 0.02), Z['fur_dark'], jit=0.08)
        paw(p, -0.09)
        coat(p, 10 + i)
        rig.add(p)

    def stand():
        p = {n: {'rot': [0.0, 0.0, 0.0]} for n in rig.order if n != 'root'}
        p['body']['pos'] = [0.0, 0.0, 0.0]
        p['jaw']['rot'][0] = 0.15
        return p

    def run(f):
        """A gallop: stretched out at 0, forelegs strike, gathered at the half-way point, hind legs drive."""
        ph = 2 * math.pi * f / 24
        c, s = math.cos(ph), S(ph)
        p = stand()
        pitch = 0.10 * s - 0.06 * c + 0.02
        p['body'].update(rot=[pitch, 0.03 * s, 0.0], pos=[0, 0.03 * math.cos(2 * ph) - 0.02, 0])
        p['hips']['rot'][0] = -0.14 + 0.2 * c
        p['neck']['rot'][0] = 0.45 + 0.12 * c - 0.5 * pitch
        p['head']['rot'][0] = -0.3 - 0.08 * c
        p['jaw']['rot'][0] = 0.32 + 0.12 * S(ph + 1)
        p['tail']['rot'] = [0.25 + 0.25 * S(ph - 1.0), 0.06 * s, 0]
        p['tail2']['rot'][0] = 0.1 + 0.3 * S(ph - 1.9)
        for side, d in (('L', 0.3), ('R', -0.3)):                                                           # the left legs lead
            a = ph + d
            p[f'legF{side}']['rot'][0] = 0.15 - 0.85 * math.cos(a)
            p[f'pawF{side}']['rot'][0] = 0.1 + 1.1 * max(0.0, -S(a)) ** 0.8                                 # folded while it swings forward
            p[f'legB{side}']['rot'][0] = -0.1 + 0.8 * math.cos(a)
            p[f'pawB{side}']['rot'][0] = -0.25 * math.cos(a) + 0.9 * max(0.0, S(a)) ** 0.8
        return p

    def attack(f):
        """Crouch, spring, and the jaws snap shut half-way through (when the game lands the bite)."""
        u = f / 24
        K = lambda *v: kf(u, tuple(zip((0, 0.28, 0.48, 0.56, 0.74, 1.0), v)))
        p = stand()
        p['body'].update(rot=[K(0, 0.12, -0.38, -0.25, 0.1, 0), 0, 0], pos=[0, K(0, -0.12, 0.10, 0.06, -0.04, 0), K(0, -0.10, 0.34, 0.36, 0.12, 0)])
        p['hips']['rot'][0] = K(0, -0.25, 0.2, 0.1, -0.1, 0)
        p['neck']['rot'][0] = K(0, 0.5, 0.55, 0.65, 0.3, 0)
        p['head']['rot'] = [K(0, -0.25, -0.5, -0.15, -0.1, 0), 0.3 * S((u - 0.54) * 34) * kf(u, ((0.54, 0), (0.6, 1), (0.8, 0))), 0]
        p['jaw']['rot'][0] = kf(u, ((0, 0.15), (0.28, 0.1), (0.44, 1.0), (0.54, 0.02, 'in'), (0.8, 0.1), (1, 0.15)))
        p['tail']['rot'][0] = K(0, 0.7, 0.2, 0.3, 0.4, 0)
        p['tail2']['rot'][0] = K(0, 0.5, -0.1, 0.2, 0.3, 0)
        for side in 'LR':
            p[f'legF{side}']['rot'][0] = K(0, 0.35, -1.05, -0.9, -0.25, 0)
            p[f'pawF{side}']['rot'][0] = K(0, 0.5, 0.15, 0.1, 0.3, 0)
            p[f'legB{side}']['rot'][0] = K(0, -0.55, 0.75, 0.6, -0.2, 0)
            p[f'pawB{side}']['rot'][0] = K(0, 0.75, -0.3, -0.2, 0.3, 0)
        return p

    def idle(f):
        """Standing its ground: head low, growling, tail lashing, one forepaw raking the turf."""
        u = f / 48
        ph = 2 * math.pi * u
        p = stand()
        p['body'].update(rot=[0.03 + 0.012 * S(2 * ph), 0.035 * S(ph), 0], pos=[0, 0.006 * S(2 * ph), 0])
        p['neck']['rot'] = [0.42 + 0.03 * S(2 * ph + 0.5), 0.12 * S(ph - 0.4), 0]
        p['head']['rot'] = [-0.22, 0.14 * S(ph - 0.9), 0.06 * S(ph)]
        p['jaw']['rot'][0] = 0.2 + 0.1 * S(2 * ph + 1)
        p['tail']['rot'] = [0.3, 0.4 * S(ph), 0]
        p['tail2']['rot'] = [0.2, 0.45 * S(ph - 0.9), 0]
        rake = kf(u, ((0.5, 0), (0.62, 1), (0.74, 0.2), (0.84, 1), (0.96, 0)))
        p['legFR']['rot'][0] = -0.3 * rake
        p['pawFR']['rot'][0] = 0.75 * rake
        return p

    rig.author = lambda: (rig.clip('walk', 24, run), rig.clip('attack', 24, attack), rig.clip('idle', 48, idle))
    return rig


# =============================================================================================== caddie wraith
def wraith(lod):
    """A dead caddie adrift in a tattered robe: a skull deep in a peaked hood, bone hands in wide sleeves, a golf bag still slung on
    its back. The robe hangs in three lengths so it can trail and billow, and it is hollow underneath, lit from inside."""
    res = RES['wraith'][lod]
    T = lambda r: max(r, 0.72 * res)
    rig = Rig('wraith', 1.0)
    J = rig.joint
    J('root', None)
    J('body', 'root', (0, 1.25, 0))
    J('skirt', 'body', (0, -0.3, 0))
    J('skirt2', 'skirt', (0, -0.45, 0))
    J('head', 'body', (0, 0.56, 0.03))
    J('jaw', 'head', (0, -0.07, 0.035))
    J('bag', 'body', (0, 0.05, -0.3))
    for s, sx in (('L', 1), ('R', -1)):
        J(f'arm{s}', 'body', (sx * 0.3, 0.33, 0.02)); J(f'fore{s}', f'arm{s}', (sx * 0.02, -0.3, 0.0))

    def robe(P, y1, r0, r1, f0, f1, z0=0.0, back=0.0):
        """The robe from y = 0 down to y1 (and on past it): an oval column that widens and trails back as it falls, in deep folds."""
        t = np.clip(P[1] / y1, 0, 1.9)
        zc = z0 - back * t * t
        rx, rz = r0[0] + (r1[0] - r0[0]) * t, r0[1] + (r1[1] - r0[1]) * t
        k = 1 + (f0 + (f1 - f0) * np.minimum(t, 1)) * np.sin(np.arctan2(P[0], P[2] - zc) * 9)
        return (np.sqrt((P[0] / (rx * k)) ** 2 + ((P[2] - zc) / (rz * k)) ** 2) - 1) * np.minimum(rx, rz)

    def cloth(p, sdf, seed, folds=9):
        """Fill a piece of the robe: the folds catch the light, the cloth is mottled and worn."""
        P = p.P
        m = p.fill(sdf, Z['cloak'], jit=0.06)
        p.paint(m, mul=1.08 + 0.3 * np.sin(np.arctan2(P[0], P[2]) * folds + 4 * vnoise(P, 3, seed)))
        p.texture(m, 9, 0.12, seed)
        p.speckle(m, 0.05, slot=Z['cloak_dark'])
        return m

    # ---- chest and shoulders under a ragged mantle, the bag strap across them
    p = Sculpt('m_body', 'body', res, ((-0.5, -0.4, -0.38), (0.5, 0.62, 0.36)), seed=401)
    P = p.P
    Pt = (P[0], P[1] - 0.42, P[2])
    torso = np.maximum(robe(Pt, -0.72, (0.2, 0.15), (0.3, 0.24), 0.0, 0.04), np.maximum(P[1] - 0.42, -0.36 - P[1]))
    torso = smin(torso, ellipsoid(P, (0, 0.33, -0.01), (0.37, 0.13, 0.19)), 0.06)                           # shoulders
    torso = smin(torso, ellipsoid(P, (0, 0.2, -0.1), (0.24, 0.24, 0.17)), 0.05)                             # a hunched back
    torso = smin(torso, capsule(P, (0, 0.4, 0), (0, 0.56, 0.02), 0.11, 0.09), 0.04)
    cloth(p, torso, 1)
    lip = max(0.02, res)
    p.fill(np.maximum(torso - lip, ragged(P, 0.13, 0.07, 9, 3) - P[1]), Z['cloak_dark'], jit=0.08)          # the mantle
    p.texture(p.slot == Z['cloak_dark'], 12, 0.2, 5)
    band = np.abs(P[1] - 0.1 + 1.6 * P[0]) / 1.887 - 0.032
    strap = torso - lip - max(0.014, 0.8 * res)
    p.fill(np.maximum(strap, band), Z['sole'], jit=0.08)                                                    # the strap, right shoulder to left hip
    p.fill(np.maximum(strap - max(0.012, 0.8 * res), rbox(P, (0.03, 0.05, 0.2), (0.032, 0.04, 0.2), 0.005)), Z['club_shaft'])   # its buckle
    p.grain()
    rig.add(p)

    # ---- the robe below the waist, in two lengths
    p = Sculpt('m_skirt', 'skirt', res, ((-0.5, -0.52, -0.5), (0.5, 0.12, 0.42)), seed=403)
    P = p.P
    sk = np.maximum(robe(P, -0.45, (0.3, 0.24), (0.385, 0.325), 0.04, 0.08, back=0.04), np.maximum(P[1], -0.5 - P[1]))
    cloth(p, union(sk, ellipsoid(P, (0, 0, 0), (0.285, 0.1, 0.225))), 2)
    p.grain()
    rig.add(p)

    p = Sculpt('m_skirt2', 'skirt2', res, ((-0.7, -0.9, -0.95), (0.7, 0.12, 0.56)), seed=404)
    P = p.P
    flat = (P[0], P[1] * 0, P[2])
    col = robe(P, -0.5, (0.385, 0.325), (0.5, 0.45), 0.08, 0.14, z0=-0.04, back=0.09)
    hem = ragged(P, -0.6, 0.24, 5, 3)                                                                       # torn to different lengths
    shell = max(0.04, 2.2 * res)
    cloth(p, union(np.maximum(col, np.maximum(P[1], hem - P[1])), ellipsoid(P, (0, 0, -0.04), (0.37, 0.1, 0.31))), 3)
    p.carve(np.where((col < -shell) & (P[1] < -0.3), -1.0, 1.0))                                            # hollow: you look up into it
    if lod < 2:
        p.carve(np.where((vnoise(flat, 13, 8) > 0.62) & (P[1] < -0.3 - 0.2 * vnoise(flat, 4, 2)), -1.0, 1.0))   # slits between the tatters
    attached(p, P[1] > -0.1)
    p.paint(((col < -0.5 * shell) & (P[1] < -0.3)) | ((col < -shell) & (P[1] < -0.3 + 2.5 * res)), slot=Z['eye'], f=0.55, glow=0.45)   # ghost-light inside
    p.speckle((P[1] < hem + 0.1) & (p.slot != Z['eye']), 0.07, slot=Z['eye'], glow=0.8)                     # and smouldering at the frayed ends
    p.grain()
    rig.add(p)

    # ---- hood and skull
    p = Sculpt('m_head', 'head', res, ((-0.26, -0.32, -0.36), (0.26, 0.34, 0.3)), seed=402)
    P = p.P
    hood = smin(ellipsoid(P, (0, 0.02, 0.0), (0.175, 0.215, 0.19)), ellipsoid(P, (0, -0.13, -0.04), (0.215, 0.17, 0.2)), 0.06)
    hood = smin(hood, capsule(P, (0, 0.14, -0.06), (0, 0.22, -0.27), 0.1, T(0.022)), 0.06)                  # the peak falls back
    opening = ellipsoid(P, (0, -0.03, 0.17), (0.115, 0.155, 0.13))
    solid = hood
    hood = np.maximum(hood, -opening)
    p.fill(hood, Z['cloak_dark'], jit=0.05)
    p.texture(p.occ, 11, 0.2, 2)
    p.paint(opening < 2.5 * res, slot=Z['dark'], f=0.5)
    p.paint((opening < 0.035) & (solid > -1.6 * res), slot=Z['cloak'], f=1.4, jit=0.08)                     # the frayed edge of the hood
    skull = smin(ellipsoid(P, (0, 0.015, 0.03), (0.088, 0.1, 0.095)), ellipsoid(P, (0, -0.05, 0.075), (0.058, 0.05, 0.05)), 0.03)
    p.fill(skull, Z['bone'], jit=0.06)
    p.paint((skull < 0) & (P[1] > 0.06), mul=0.7)                                                           # in the hood's shadow
    p.paint((skull < 0) & (P[1] < -0.02) & (np.abs(P[0]) > 0.035), mul=0.75)                                # hollow cheeks
    for sx in (-1, 1):
        p.carve(sphere(P, (sx * 0.04, 0.012, 0.118), 0.027))
        p.paint(sphere(P, (sx * 0.04, 0.012, 0.118), 0.027 + 1.2 * res), slot=Z['dark'], f=0.5)
        p.fill(sphere(P, (sx * 0.04, 0.012, 0.1), max(0.015, 0.62 * res)), Z['eye'], glow=1.0)
    p.paint(ellipsoid(P, (0, -0.032, 0.125), (0.014, 0.022, 0.03)), slot=Z['dark'], f=0.5)                  # nose
    row = (skull < 0) & (P[1] < -0.076) & (P[2] > 0.075)
    p.paint(row, slot=Z['tooth'], f=1.05)
    p.paint(row & (np.sin(P[0] * 2 * math.pi / max(0.022, 2 * res)) < -0.3), slot=Z['mouth_dark'])
    p.fill(sphere(P, (0, -0.1, 0.02), 0.035), Z['eye'], f=0.7, glow=0.7)                                    # a light in the throat
    p.grain()
    rig.add(p)

    p = Sculpt('m_jaw', 'jaw', res, ((-0.1, -0.1, -0.08), (0.1, 0.06, 0.14)), seed=405)
    P = p.P
    jaw = capsule(P, (-0.034, -0.038, 0.072), (0.034, -0.038, 0.072), T(0.017))
    for sx in (-1, 1):
        jaw = union(jaw, capsule(P, (sx * 0.042, -0.034, 0.066), (sx * 0.06, 0.012, -0.02), T(0.013)))
    p.fill(jaw, Z['bone'], jit=0.06)
    for x in (-0.03, -0.015, 0.0, 0.015, 0.03):
        p.fill(capsule(P, (x, -0.028, 0.082), (x, -0.008, 0.084), T(0.0062)), Z['tooth'], f=1.05)
    p.grain()
    rig.add(p)

    # ---- the bag: tan leather, dark bands, a pocket, a filthy towel, and the clubs it still carries
    p = Sculpt('m_bag', 'bag', res, ((-0.48, -0.5, -0.17), (0.32, 0.74, 0.17)), seed=430)
    P = p.P
    Q = rot_z(P, (0, 0, 0), -0.447)                                                                         # along the bag, bottom to top
    tube = smin(cylinder(Q, (0, 0, 0), 0.095, 0.36), ellipsoid(Q, (0, -0.34, 0), (0.095, 0.07, 0.095)), 0.02)
    p.fill(tube, Z['bandage'], jit=0.07)
    p.texture(p.occ, 14, 0.15, 3)
    p.paint((np.abs(Q[1] + 0.06) < 0.022) | (np.abs(Q[1] - 0.2) < 0.022), slot=Z['sole'])
    p.fill(cylinder(Q, (0, 0.355, 0), 0.107, 0.028), Z['sole'], jit=0.06)
    p.fill(rbox(Q, (0, -0.2, -0.085), (0.055, 0.09, 0.03), 0.015), Z['sole'], f=1.25, jit=0.06)
    p.carve(cylinder(Q, (0, 0.39, 0), 0.075, 0.035))
    p.paint(cylinder(Q, (0, 0.35, 0), 0.08, 0.04), slot=Z['dark'])
    w = max(0.012, 0.6 * res)
    towel = np.maximum(rbox(Q, (-0.1 - w, 0.16, 0.0), (w, 0.14, 0.055), 0.004), ragged((Q[2], Q[1], Q[0]), 0.06, 0.03, 30, 4) - Q[1])
    p.fill(towel, Z['shirt'], jit=0.08)
    p.speckle(p.slot == Z['shirt'], 0.12, slot=Z['blood'])
    for x, z, top, kind in ((-0.035, 0.02, 0.63, 'wood'), (0.03, -0.03, 0.57, 'iron'), (0.0, 0.045, 0.5, 'putter'), (0.045, 0.03, 0.61, 'iron')):
        hx, hz = x * 1.6, z * 1.6
        p.fill(capsule(Q, (x, 0.3, z), (hx, top, hz), T(0.009)), Z['club_shaft'])
        if kind == 'wood':
            p.fill(ellipsoid(Q, (hx - 0.02, top + 0.012, hz), (0.046, 0.03, 0.036)), Z['club_head'], jit=0.04)
        elif kind == 'iron':
            p.fill(rbox(Q, (hx + 0.024, top + 0.005, hz), (0.034, 0.02, T(0.008)), 0.004), Z['club_shaft'], f=1.25)
        else:
            p.fill(rbox(Q, (hx, top + 0.005, hz - 0.015), (T(0.01), 0.014, 0.042), 0.003), Z['club_head'])
    p.grain()
    rig.add(p)

    # ---- arms: a sleeve to the elbow, then a wide torn cuff with a long bone hand in it
    for i, (s, sx) in enumerate((('L', 1), ('R', -1))):
        p = Sculpt(f'm_arm{s}', f'arm{s}', res, ((-0.17, -0.42, -0.16), (0.17, 0.14, 0.16)), seed=410 + i)
        P = p.P
        up = smin(sphere(P, (0, 0, 0), 0.105), capsule(P, (0, 0, 0), (sx * 0.02, -0.3, 0.0), 0.095, 0.086), 0.03)
        cloth(p, smin(up, sphere(P, (sx * 0.02, -0.3, 0), 0.09), 0.02), 4 + i, folds=5)
        p.grain()
        rig.add(p)

        p = Sculpt(f'm_fore{s}', f'fore{s}', res, ((-0.2, -0.6, -0.24), (0.2, 0.12, 0.2)), seed=420 + i)
        P = p.P
        t = np.clip(-P[1] / 0.3, 0, 1.2)
        rad = np.sqrt(P[0] ** 2 + (P[2] + 0.03 * t) ** 2)
        r = 0.086 + 0.05 * t ** 1.5
        sl = np.maximum(rad - r, np.maximum(P[1], ragged(P, -0.3, 0.035, 14, 6 + i) - P[1]))
        sl = union(sl, sphere(P, (0, 0, 0), 0.088), capsule(P, (0, -0.2, -0.085), (0, -0.47, -0.13), 0.065, T(0.016)))   # the sleeve's long tail
        cloth(p, sl, 6 + i, folds=5)
        sh = max(0.03, 2 * res)
        p.carve(np.where((rad < r - sh) & (P[1] < -0.17), -1.0, 1.0))
        p.paint((rad < r - sh + 1.1 * res) & (P[1] < -0.15), slot=Z['dark'], f=0.6)
        bone = lambda a, b, ra, rb=None: p.fill(capsule(P, a, b, T(ra), T(ra if rb is None else rb)), Z['bone'], jit=0.06)
        bone((0, -0.2, 0), (0, -0.36, -0.005), 0.02, 0.022)
        p.fill(ellipsoid(P, (0, -0.39, -0.008), (0.037, 0.04, max(0.017, 0.62 * res))), Z['bone'], jit=0.06)
        for k, x in enumerate((-0.031, -0.0105, 0.0105, 0.031)):                                            # long fingers, hooked like claws
            L = (0.1, 0.125, 0.13, 0.105)[k]
            a, b, c = (x, -0.42, -0.01), (x * 1.5, -0.42 - 0.6 * L, -0.03), (x * 1.75, -0.42 - L, -0.075)
            bone(a, b, 0.0095); bone(b, c, 0.0085, 0.0045)
        bone((-sx * 0.032, -0.385, -0.012), (-sx * 0.062, -0.435, -0.05), 0.0095, 0.005)
        p.grain()
        rig.add(p)

    def hover():
        p = {n: {'rot': [0.0, 0.0, 0.0]} for n in rig.order if n != 'root'}
        p['body']['pos'] = [0.0, 0.0, 0.0]
        return p

    def glide(f):
        """Bearing down on the golfer: leaning in, the robe streaming behind, clawing the air one hand after the other."""
        ph = 2 * math.pi * f / 48
        p = hover()
        p['body'].update(rot=[0.32 + 0.04 * S(ph), 0.06 * S(ph), 0.05 * S(ph - 0.6)], pos=[0, 0.07 * S(ph), 0])
        p['skirt']['rot'] = [0.22 + 0.1 * S(2 * ph - 0.9), 0, 0.07 * S(ph - 1.2)]
        p['skirt2']['rot'] = [0.3 + 0.16 * S(2 * ph - 2.0), 0, 0.1 * S(ph - 2.1)]
        p['head']['rot'] = [-0.3 + 0.04 * S(2 * ph), 0.12 * S(ph + 0.5), 0]
        p['jaw']['rot'][0] = 0.25 + 0.15 * S(2 * ph + 1)
        p['bag']['rot'] = [-0.05 + 0.04 * S(2 * ph - 1.5), 0, 0.05 * S(ph - 1)]
        for s, sg in (('L', 1), ('R', -1)):
            a = ph + (0 if s == 'L' else math.pi)
            p[f'arm{s}']['rot'] = [-1.35 + 0.3 * S(a), 0, sg * (0.12 + 0.08 * S(a + 1))]
            p[f'fore{s}']['rot'] = [-0.45 - 0.35 * S(a - 0.8), 0, 0]
        return p

    def idle(f):
        """Hanging in the air: the robe stirs, the head cocks and turns, the fingers wait."""
        ph = 2 * math.pi * f / 48
        p = hover()
        p['body'].update(rot=[0.08 + 0.03 * S(ph), 0.1 * S(ph), 0.03 * S(ph + 1)], pos=[0, 0.05 * S(ph), 0])
        p['skirt']['rot'] = [0.05 + 0.06 * S(2 * ph - 0.9), 0, 0.06 * S(ph - 1.0)]
        p['skirt2']['rot'] = [0.08 + 0.1 * S(2 * ph - 2.0), 0, 0.09 * S(ph - 1.9)]
        p['head']['rot'] = [-0.05 + 0.04 * S(ph + 2), 0.3 * S(ph - 0.5), 0.12 * S(ph)]
        p['jaw']['rot'][0] = 0.1 + 0.08 * S(2 * ph)
        p['bag']['rot'] = [0.03 * S(2 * ph - 1.5), 0, 0.04 * S(ph - 1)]
        for s, sg in (('L', 1), ('R', -1)):
            p[f'arm{s}']['rot'] = [-0.35 + 0.1 * S(ph + sg), 0, sg * (0.45 + 0.1 * S(ph))]
            p[f'fore{s}']['rot'] = [-0.7 + 0.2 * S(2 * ph + sg), 0, 0]
        return p

    def attack(f):
        """Rears up with both claws overhead, shrieking, then rakes them down as it lunges; the blow lands half-way through."""
        u = f / 24
        K = lambda *v: kf(u, tuple(zip((0, 0.3, 0.5, 0.62, 0.8, 1.0), v, ('s', 'out', 'in', 'out', 's', 's'))))
        p = hover()
        p['body'].update(rot=[K(0.08, -0.35, 0.55, 0.48, 0.2, 0.08), 0, 0], pos=[0, K(0, 0.14, -0.12, -0.1, 0, 0), K(0, -0.12, 0.38, 0.4, 0.15, 0)])
        p['skirt']['rot'][0] = K(0.05, -0.2, 0.3, 0.25, 0.1, 0.05)
        p['skirt2']['rot'][0] = K(0.08, -0.3, 0.4, 0.35, 0.15, 0.08)
        p['head']['rot'][0] = K(-0.05, -0.1, -0.55, -0.35, -0.1, -0.05)
        p['jaw']['rot'][0] = K(0.1, 0.7, 0.95, 0.5, 0.2, 0.1)
        p['bag']['rot'][0] = K(0, 0.15, -0.25, -0.1, 0, 0)
        for s, sg in (('L', 1), ('R', -1)):
            p[f'arm{s}']['rot'] = [K(-0.35, -2.75, -1.9, -1.0, -0.5, -0.35), 0, sg * K(0.45, 0.5, -0.1, -0.35, 0.2, 0.45)]
            p[f'fore{s}']['rot'][0] = K(-0.7, -0.9, -0.15, -0.5, -0.7, -0.7)
        return p

    rig.author = lambda: (rig.clip('walk', 48, glide), rig.clip('attack', 24, attack), rig.clip('idle', 48, idle))
    return rig


# =============================================================================================== fairway brute
def brute(lod):
    """An ogre of the back nine: a barrel chest with a furnace burning behind its ribs, a small horned head sunk between the shoulders,
    tusks, arms down to its knees ending in charred fists, clawed feet, broken shackles, and a flagstick somebody once ran through it."""
    res = RES['brute'][lod]
    T = lambda r: max(r, 0.72 * res)
    FLAG = (-0.45, 0.0, -0.25)                                                                              # how the flagstick leans at rest
    rig = Rig('brute', 1.0)
    J = rig.joint
    J('root', None)
    J('hips', 'root', (0, 1.0, 0))
    J('flapF', 'hips', (0, 0.06, 0.25)); J('flapB', 'hips', (0, 0.06, -0.23))
    for s, sx in (('L', 1), ('R', -1)):
        J(f'thigh{s}', 'hips', (sx * 0.23, -0.02, 0)); J(f'shin{s}', f'thigh{s}', (0, -0.46, 0.02)); J(f'foot{s}', f'shin{s}', (0, -0.4, -0.02))
    J('torso', 'hips', (0, 0.08, 0))
    J('chest', 'torso', (0, 0.38, 0))
    J('head', 'chest', (0, 0.4, 0.15))
    J('jaw', 'head', (0, 0.0, 0.03))
    J('flag', 'chest', (0.2, 0.4, -0.2), FLAG)
    for s, sx in (('L', 1), ('R', -1)):
        J(f'upperarm{s}', 'chest', (sx * 0.53, 0.34, 0)); J(f'forearm{s}', f'upperarm{s}', (0, -0.5, 0))

    def hide(p, sdf, seed):
        """Thick red hide, blotched and pitted."""
        m = p.fill(sdf, Z['skin'], jit=0.05)
        p.paint(m & (vnoise(p.P, 7, seed) > 0.6), slot=Z['skin_rot'], jit=0.05)
        p.texture(m, 10, 0.14, seed)
        p.speckle(m, 0.06, slot=Z['skin_rot'])
        return m

    def charred(p, m, below, seed):
        """The hide burnt black below a ragged line."""
        p.paint(m & (p.P[1] < below + 0.16 * (vnoise(p.P, 6, seed) - 0.5)), slot=Z['dark'], jit=0.06)

    # ---- legs: ragged shorts, spiked kneecaps, shins burnt black, three-clawed feet
    for i, (s, sx) in enumerate((('L', 1), ('R', -1))):
        p = Sculpt(f'm_thigh{s}', f'thigh{s}', res, ((-0.27, -0.6, -0.27), (0.27, 0.2, 0.3)), seed=501 + i)
        P = p.P
        leg = smin(capsule(P, (0, 0.02, 0), (0, -0.46, 0.02), 0.175, 0.12), ellipsoid(P, (0, -0.2, 0.06), (0.15, 0.2, 0.14)), 0.05)
        hide(p, smin(leg, sphere(P, (0, -0.46, 0.02), 0.125), 0.03), 1 + i)
        shorts = (capsule(P, (0, 0.04, 0), (0, -0.3, 0.01), 0.2, 0.185) < 0) & (P[1] > ragged(P, -0.2 - 0.05 * i, 0.07, 8, 3 + i))
        m = p.fill(np.where(shorts, -1.0, 1.0), Z['pants'], jit=0.05)
        p.texture(m, 12, 0.14, 2)
        p.speckle(m, 0.05, slot=Z['blood'])
        cap = smin(ellipsoid(P, (0, -0.45, 0.125), (0.085, 0.1, 0.05)), capsule(P, (0, -0.43, 0.15), (0, -0.4, 0.25), T(0.04), T(0.012)), 0.02)
        p.fill(cap, Z['bone'], jit=0.05)
        p.grain()
        rig.add(p)

        p = Sculpt(f'm_shin{s}', f'shin{s}', res, ((-0.22, -0.5, -0.24), (0.22, 0.12, 0.2)), seed=503 + i)
        P = p.P
        shin = smin(capsule(P, (0, 0, 0), (0, -0.4, -0.02), 0.11, 0.085), ellipsoid(P, (0, -0.14, -0.06), (0.1, 0.17, 0.11)), 0.04)
        shin = smin(shin, sphere(P, (0, -0.4, -0.02), 0.09), 0.03)
        m = hide(p, shin, 5 + i)
        charred(p, m, -0.2, 7 + i)
        cracks(p, shin, P[1] < -0.14, 7, 9 + i)
        if s == 'L':                                                                                        # a shackle and what is left of its chain
            p.fill(cylinder(P, (0, -0.31, -0.015), 0.122, 0.04), Z['club_shaft'], jit=0.05)
            for k in range(2):
                y = -0.33 - 0.07 * k
                p.fill(capsule(P, (0.135, y, 0.012 * (-1) ** k), (0.14, y - 0.055, -0.012 * (-1) ** k), T(0.022)), Z['club_shaft'], f=0.8 if k else 1.0)
        p.grain()
        rig.add(p)

        p = Sculpt(f'm_foot{s}', f'foot{s}', res, ((-0.24, -0.12, -0.2), (0.24, 0.12, 0.46)), seed=505 + i)
        P = p.P
        foot = smin(ellipsoid(P, (0, -0.04, 0.07), (0.125, 0.085, 0.2)), sphere(P, (0, -0.03, -0.06), 0.1), 0.05)
        foot = smin(foot, capsule(P, (0, 0.02, -0.01), (0, 0.08, -0.005), 0.09), 0.03)
        for x in (-0.085, 0.0, 0.085):
            foot = smin(foot, capsule(P, (x, -0.06, 0.2), (x * 1.5, -0.07, 0.32), 0.052, 0.045), 0.02)
        m = p.fill(foot, Z['dark'], jit=0.06)
        p.texture(m, 9, 0.2, 3)
        cracks(p, foot, P[1] > -0.1, 8, 11 + i)
        for x in (-0.085, 0.0, 0.085):
            p.fill(capsule(P, (x * 1.5, -0.065, 0.33), (x * 1.7, -0.098, 0.43), T(0.034), T(0.01)), Z['claw'], jit=0.05)
        p.grain()
        rig.add(p)

    # ---- hips: a studded belt with a golf ball for a buckle, and two rags hanging from it
    p = Sculpt('m_hips', 'hips', res, ((-0.44, -0.28, -0.3), (0.44, 0.26, 0.36)), seed=510)
    P = p.P
    pel = smin(ellipsoid(P, (0, 0.0, 0), (0.37, 0.2, 0.24)), ellipsoid(P, (0, -0.1, 0), (0.3, 0.16, 0.21)), 0.05)
    m = p.fill(pel, Z['pants'], jit=0.05)
    p.texture(m, 12, 0.14, 2)
    p.speckle(m, 0.05, slot=Z['blood'])
    p.fill(np.maximum(ellipsoid(P, (0, 0.06, 0), (0.4, 0.3, 0.27)), np.abs(P[1] - 0.1) - 0.05), Z['belt'], jit=0.06)
    p.paint((p.slot == Z['belt']) & (np.abs(P[1] - 0.1) < 0.022) & (np.sin(np.arctan2(P[0], P[2]) * 12) > 0.7), slot=Z['club_shaft'])
    p.fill(sphere(P, (0, 0.1, 0.27), 0.065), Z['club_head'], jit=0.03)
    p.speckle(p.slot == Z['club_head'], 0.14, slot=Z['club_shaft'])
    p.grain()
    rig.add(p)
    for nm, sd in (('flapF', 512), ('flapB', 513)):
        p = Sculpt(f'm_{nm}', nm, res, ((-0.2, -0.64, -0.06), (0.2, 0.06, 0.06)), seed=sd)
        P = p.P
        w = 0.15 - 0.04 * np.clip(-P[1] / 0.5, 0, 1)
        rag = np.maximum(np.maximum(np.abs(P[0]) - w, np.abs(P[2] - 0.012 * np.sin(P[0] * 30)) - T(0.016)),
                         np.maximum(P[1] - 0.03, ragged((P[0], P[1], P[0] * 0), -0.48, 0.08, 14, sd) - P[1]))
        m = p.fill(rag, Z['shirt'], jit=0.07)
        p.texture(m, 12, 0.2, sd)
        p.speckle(m, 0.08, slot=Z['blood'])
        p.grain()
        rig.add(p)

    # ---- belly
    p = Sculpt('m_torso', 'torso', res, ((-0.42, -0.18, -0.32), (0.42, 0.5, 0.36)), seed=520)
    P = p.P
    belly = smin(ellipsoid(P, (0, 0.02, 0.0), (0.33, 0.17, 0.23)), ellipsoid(P, (0, 0.2, 0.03), (0.35, 0.25, 0.27)), 0.06)
    m = hide(p, belly, 20)
    p.paint(m & (P[2] > 0.1) & (np.abs(P[0]) < 0.013), mul=0.72)                                            # the muscles of the belly
    p.paint(m & (P[2] > 0.1) & (np.abs(np.abs(P[1] - 0.14) - 0.07) < 0.011) & (np.abs(P[0]) < 0.18), mul=0.76)
    cracks(p, belly, (P[1] > 0.22) & (P[2] > 0.05), 6, 21)
    p.grain()
    rig.add(p)

    # ---- chest: the furnace behind a grate of ribs, a humped back with spikes
    p = Sculpt('m_chest', 'chest', res, ((-0.7, -0.3, -0.6), (0.7, 0.62, 0.44)), seed=530)
    P = p.P
    ch = smin(ellipsoid(P, (0, 0.12, 0.0), (0.48, 0.3, 0.3)), ellipsoid(P, (0, -0.1, 0.01), (0.37, 0.2, 0.26)), 0.08)
    for sx in (-1, 1):
        ch = smin(ch, ellipsoid(P, (sx * 0.2, 0.14, 0.2), (0.21, 0.16, 0.12)), 0.04)
    ch = smin(ch, capsule(P, (-0.43, 0.33, -0.02), (0.43, 0.33, -0.02), 0.17), 0.08)
    ch = smin(ch, ellipsoid(P, (0, 0.3, -0.17), (0.36, 0.25, 0.2)), 0.08)
    ch = smin(ch, capsule(P, (0, 0.36, 0.04), (0, 0.42, 0.14), 0.16), 0.05)
    hide(p, ch, 30)
    fc = (0, 0.1, 0.26)
    cav = ellipsoid(P, fc, (0.15, 0.17, 0.13))
    p.carve(cav)
    p.paint((cav < 0.05) & (ch > -2.5 * res), slot=Z['dark'], jit=0.06)                                     # a scorched rim
    p.paint(cav < 2.2 * res, slot=Z['ember'], glow=0.9)                                                     # the walls glow
    p.fill(ellipsoid(P, (0, 0.1, 0.17), (0.11, 0.13, 0.06)), Z['ember'], glow=1.0, f=1.2)                   # the fire itself
    cracks(p, ch, (sphere(P, fc, 0.44) < 0) & (cav > 0.05) & (P[2] > 0.0), 6, 31)
    for y in (-0.03, 0.05, 0.13, 0.21):
        for sx in (-1, 1):
            p.fill(capsule(P, (sx * 0.19, y + 0.03, 0.2), (sx * 0.02, y, 0.31), T(0.02)), Z['bone'], jit=0.05)
    p.fill(capsule(P, (0, -0.06, 0.31), (0, 0.25, 0.3), T(0.024)), Z['bone'], jit=0.05)
    for a, b, r in (((0, 0.44, -0.24), (0, 0.6, -0.42), 0.055), ((0, 0.24, -0.33), (0, 0.32, -0.54), 0.06), ((0, 0.02, -0.27), (0, 0.02, -0.44), 0.05)):
        p.fill(capsule(P, a, b, T(r), T(0.012)), Z['bone'], jit=0.05)
    p.grain()
    rig.add(p)

    # ---- the flagstick through its shoulder, the flag in tatters
    p = Sculpt('m_flag', 'flag', res, ((-0.08, -0.2, -0.42), (0.08, 0.94, 0.08)), seed=540)
    P = p.P
    p.fill(capsule(P, (0, -0.16, 0), (0, 0.88, 0), T(0.016)), Z['club_shaft'])
    p.fill(sphere(P, (0, 0.89, 0), T(0.026)), Z['club_head'])
    pole = p.occ.copy()
    pen = np.maximum(np.maximum(np.abs(P[0] - 0.02 * np.sin(P[2] * 22)) - T(0.012), np.abs(P[1] - 0.72) - 0.13 * (1 + P[2] / 0.36)),
                     np.maximum(P[2], -0.36 - P[2]))
    m = p.fill(pen, Z['pupil'], jit=0.08)
    p.paint(m & (vnoise(P, 9, 4) > 0.62), mul=0.7)
    if lod < 2:
        p.carve(np.where((vnoise((P[0] * 0, P[1], P[2]), 13, 6) > 0.7) & (P[2] < -0.1) & ~pole, -1.0, 1.0))
    attached(p, pole)
    p.grain()
    rig.add(p)

    # ---- head: a heavy brow, coals for eyes, bull's horns
    p = Sculpt('m_head', 'head', res, ((-0.46, -0.12, -0.24), (0.46, 0.58, 0.32)), seed=550)
    P = p.P
    sk = smin(ellipsoid(P, (0, 0.1, 0.0), (0.155, 0.15, 0.165)), ellipsoid(P, (0, 0.04, 0.11), (0.115, 0.075, 0.1)), 0.05)
    sk = smin(sk, capsule(P, (-0.1, 0.135, 0.12), (0.1, 0.135, 0.12), 0.05), 0.03)
    for sx in (-1, 1):
        sk = union(sk, capsule(P, (sx * 0.15, 0.08, -0.03), (sx * 0.24, 0.14, -0.08), 0.035, T(0.012)))
    hide(p, sk, 50)
    for sx in (-1, 1):
        e = (sx * 0.068, 0.095, 0.15)
        p.carve(sphere(P, e, 0.032))
        p.paint(sphere(P, e, 0.032 + 1.3 * res), slot=Z['dark'], f=0.6)
        p.fill(sphere(P, (e[0], e[1], e[2] - 0.012), max(0.017, 0.62 * res)), Z['ember'], glow=1.0, f=1.2)
        p.paint(sphere(P, (sx * 0.03, 0.03, 0.205), 0.016), slot=Z['dark'])                                 # nostrils
    row = (sk < 0) & (P[1] < -0.005) & (P[2] > 0.1)
    p.paint(row, slot=Z['tooth'])
    p.paint(row & (np.sin(P[0] * 2 * math.pi / max(0.04, 2 * res)) < -0.2), slot=Z['mouth_dark'])
    for sx in (-1, 1):
        a, b, c = (sx * 0.12, 0.17, -0.01), (sx * 0.3, 0.2, 0.0), (sx * 0.38, 0.44, 0.1)
        m = p.fill(smin(capsule(P, a, b, 0.062, 0.05), capsule(P, b, c, 0.05, T(0.012)), 0.03), Z['bone'], jit=0.05)
        p.paint(m & (np.sin(np.abs(P[0]) * 70) > 0.5) & (np.abs(P[0]) < 0.3), mul=0.78)                     # growth rings
    p.grain()
    rig.add(p)

    p = Sculpt('m_jaw', 'jaw', res, ((-0.2, -0.16, -0.1), (0.2, 0.2, 0.3)), seed=552)
    P = p.P
    jw = smin(ellipsoid(P, (0, -0.06, 0.09), (0.135, 0.06, 0.13)), ellipsoid(P, (0, -0.075, 0.17), (0.09, 0.05, 0.06)), 0.03)
    jw = np.maximum(jw, P[1] + 0.035)
    m = hide(p, jw, 52)
    p.paint(m & (P[1] > -0.035 - 1.5 * res) & (ellipsoid(P, (0, -0.06, 0.09), (0.105, 0.06, 0.1)) < 0), slot=Z['mouth_dark'])
    p.fill(np.maximum(sphere(P, (0, -0.04, 0.0), 0.05), P[1] + 0.02), Z['ember'], glow=0.8)                 # the furnace shows in its throat
    for sx in (-1, 1):
        tusk = smin(capsule(P, (sx * 0.095, -0.05, 0.15), (sx * 0.11, 0.04, 0.2), T(0.032), T(0.024)),
                    capsule(P, (sx * 0.11, 0.04, 0.2), (sx * 0.1, 0.13, 0.2), T(0.024), T(0.008)), 0.01)
        p.fill(tusk, Z['tooth'], jit=0.04)
    for x in (-0.05, -0.017, 0.017, 0.05):
        p.fill(capsule(P, (x, -0.04, 0.2), (x, -0.012, 0.2), T(0.011), T(0.006)), Z['tooth'])
    p.grain()
    rig.add(p)

    # ---- arms: spiked shoulders, forearms like barrels, shackled wrists, fists burnt to cinder with bone knuckles
    for i, (s, sx) in enumerate((('L', 1), ('R', -1))):
        p = Sculpt(f'm_upperarm{s}', f'upperarm{s}', res, ((-0.38, -0.66, -0.32), (0.38, 0.42, 0.32)), seed=560 + i)
        P = p.P
        up = smin(sphere(P, (0, 0, 0), 0.215), capsule(P, (0, -0.05, 0), (0, -0.5, 0), 0.165, 0.125), 0.06)
        up = smin(up, ellipsoid(P, (0, -0.24, 0.05), (0.13, 0.19, 0.14)), 0.04)
        up = smin(up, sphere(P, (0, -0.5, 0), 0.13), 0.03)
        hide(p, up, 60 + i)
        cracks(p, up, P[1] > -0.1, 6, 62 + i)
        for a, b, r in (((sx * 0.1, 0.13, 0), (sx * 0.25, 0.36, 0), 0.058), ((sx * 0.15, 0.05, 0.12), (sx * 0.3, 0.2, 0.24), 0.045),
                        ((sx * 0.15, 0.05, -0.12), (sx * 0.3, 0.2, -0.24), 0.045)):
            p.fill(capsule(P, a, b, T(r), T(0.01)), Z['bone'], jit=0.05)
        p.grain()
        rig.add(p)

        p = Sculpt(f'm_forearm{s}', f'forearm{s}', res, ((-0.28, -0.84, -0.3), (0.28, 0.2, 0.28)), seed=570 + i)
        P = p.P
        fa = smin(capsule(P, (0, 0, 0), (0, -0.46, 0), 0.13, 0.135), ellipsoid(P, (0, -0.25, 0.0), (0.165, 0.2, 0.165)), 0.05)
        m = hide(p, fa, 70 + i)
        charred(p, m, -0.24, 71 + i)
        fist = smin(rbox(P, (0, -0.63, 0.02), (0.15, 0.13, 0.15), 0.07), capsule(P, (-sx * 0.12, -0.56, 0.08), (-sx * 0.1, -0.68, 0.14), 0.055, 0.045), 0.03)
        m = p.fill(fist, Z['dark'], jit=0.06)
        p.texture(m, 9, 0.2, 3)
        cracks(p, union(fa, fist), P[1] < -0.12, 6, 72 + i)
        for x in (-0.1, -0.035, 0.035, 0.1):
            p.fill(sphere(P, (x, -0.75, 0.07), T(0.042)), Z['claw'], jit=0.05)
        p.fill(cylinder(P, (0, -0.47, 0), 0.16, 0.04), Z['club_shaft'], jit=0.05)
        if s == 'R':
            for k in range(3):
                y = -0.5 - 0.075 * k
                p.fill(capsule(P, (sx * 0.175, y, 0.012 * (-1) ** k), (sx * 0.175, y - 0.055, -0.012 * (-1) ** k), T(0.022)), Z['club_shaft'], f=0.8 if k % 2 else 1.0)
        p.fill(capsule(P, (0, 0.0, -0.1), (0, 0.07, -0.27), T(0.05), T(0.01)), Z['bone'], jit=0.05)        # an elbow spike
        p.grain()
        rig.add(p)

    # ---- clips
    def stand():
        p = {n: {'rot': [0.0, 0.0, 0.0]} for n in rig.order if n != 'root'}
        p['hips']['pos'] = [0.0, 0.0, 0.0]
        p['flag']['rot'] = list(FLAG)
        return p

    def leg(p, s, th, flex, splay=0.0, lean=0.0):
        """One leg: thigh swing, knee bend, the foot kept flat on the ground."""
        sg = 1 if s == 'L' else -1
        p[f'thigh{s}']['rot'] = [th, 0, sg * splay + lean]
        p[f'shin{s}']['rot'] = [flex, 0, 0]
        p[f'foot{s}']['rot'] = [-(p['hips']['rot'][0] + th + flex), 0, -(sg * splay + lean)]

    def plant(p):
        """Set the height of the hips so that the lower foot stands on the ground."""
        ext = []
        for s in 'LR':
            a = p['hips']['rot'][0] + p[f'thigh{s}']['rot'][0]
            ext.append(0.14 + 0.46 * math.cos(a) + 0.4 * math.cos(a + p[f'shin{s}']['rot'][0]))
        p['hips']['pos'][1] = max(ext) - 1.0
        return p

    def walk(f):
        """A knuckle-dragging stomp: the weight thrown over each foot as it lands, the long arms swinging against the legs."""
        ph = 4 * math.pi * f / 48
        c = math.cos(ph)
        p = stand()
        p['hips'].update(rot=[0.1, 0.1 * S(ph), 0.04 * c], pos=[0.045 * c, 0, 0])
        p['torso']['rot'] = [0.22, -0.1 * S(ph), -0.03 * c]
        p['chest']['rot'] = [0.2 + 0.04 * S(2 * ph + 0.6), -0.12 * S(ph), -0.06 * c]
        p['head']['rot'] = [-0.3 + 0.05 * S(2 * ph + 1.2), 0.15 * S(ph + 0.8), 0.05 * c]
        p['jaw']['rot'][0] = 0.25 + 0.12 * S(2 * ph + 2.0)
        p['flapF']['rot'][0] = -0.1 + 0.2 * S(2 * ph + 0.5)
        p['flapB']['rot'][0] = -0.1 + 0.2 * S(2 * ph + 2.0)
        p['flag']['rot'] = [FLAG[0] + 0.08 * S(2 * ph - 1.2), 0, FLAG[2] + 0.06 * S(ph - 0.8)]
        for s, sg in (('L', 1), ('R', -1)):
            leg(p, s, sg * S(ph) * 0.42 - 0.1, 0.12 + 0.75 * max(0.0, -sg * c), 0.08)
            p[f'upperarm{s}']['rot'] = [-0.6 - sg * 0.42 * S(ph), 0, sg * 0.18]
            p[f'forearm{s}']['rot'] = [-0.32 + sg * 0.2 * S(ph - 0.5), 0, 0]
        return plant(p)

    def idle(f):
        """Waiting: it heaves for breath, shifts its weight from foot to foot, swings its head about and, once, roars."""
        ph = 2 * math.pi * f / 48
        roar = max(0.0, S(ph - 1.0)) ** 4
        p = stand()
        p['hips'].update(rot=[0.06, 0, 0.02 * S(ph)], pos=[0.04 * S(ph), 0, 0])
        p['torso']['rot'] = [0.16 + 0.02 * S(2 * ph - 0.6) - 0.1 * roar, 0, -0.03 * S(ph)]
        p['chest']['rot'] = [0.14 + 0.05 * S(2 * ph) - 0.14 * roar, 0.06 * S(ph), -0.03 * S(ph)]
        p['head']['rot'] = [-0.2 - 0.3 * roar, 0.35 * S(ph + 0.4), 0.06 * S(ph)]
        p['jaw']['rot'][0] = 0.15 + 0.06 * S(2 * ph + 1) + 0.7 * roar
        p['flapF']['rot'][0] = -0.06 + 0.04 * S(ph + 1)
        p['flapB']['rot'][0] = -0.06 + 0.04 * S(ph + 2)
        p['flag']['rot'] = [FLAG[0] + 0.04 * S(2 * ph - 1.2), 0, FLAG[2] + 0.04 * S(ph - 0.8)]
        for s, sg in (('L', 1), ('R', -1)):
            leg(p, s, -0.16, 0.25, 0.1, -0.047 * S(ph))
            p[f'upperarm{s}']['rot'] = [-0.3 + 0.04 * S(2 * ph + sg) + 0.35 * roar, 0, sg * (0.22 + 0.05 * S(2 * ph) + 0.25 * roar)]
            p[f'forearm{s}']['rot'] = [-0.35 - 0.1 * S(2 * ph + 1 + sg) - 0.4 * roar, 0, 0]
        return plant(p)

    def attack(f):
        """Rears back with both fists over its head, roaring, and brings them down like a hammer; they hit the ground half-way through."""
        u = f / 24
        K = lambda *v: kf(u, tuple(zip((0, 0.3, 0.5, 0.6, 0.8, 1.0), v, ('s', 'out', 'in', 'out', 's', 's'))))
        p = stand()
        p['hips'].update(rot=[K(0.06, -0.08, 0.3, 0.3, 0.15, 0.06), 0, 0], pos=[0, 0, K(0, 0.0, -0.07, -0.07, -0.03, 0)])
        p['torso']['rot'][0] = K(0.16, -0.2, 0.5, 0.52, 0.3, 0.16)
        p['chest']['rot'][0] = K(0.14, -0.3, 0.5, 0.52, 0.3, 0.14)
        p['head']['rot'][0] = K(-0.2, -0.45, -0.7, -0.6, -0.35, -0.2)
        p['jaw']['rot'][0] = K(0.15, 0.9, 0.6, 0.3, 0.2, 0.15)
        p['flapF']['rot'][0] = K(-0.06, 0.2, -0.5, -0.4, -0.15, -0.06)
        p['flapB']['rot'][0] = K(-0.06, 0.1, -0.6, -0.4, -0.15, -0.06)
        p['flag']['rot'] = [FLAG[0] + K(0, -0.15, 0.3, 0.1, -0.08, 0), 0, FLAG[2]]
        for s, sg in (('L', 1), ('R', -1)):
            leg(p, s, K(-0.16, -0.05, -1.05, -1.1, -0.6, -0.16), K(0.25, 0.15, 1.4, 1.5, 0.8, 0.25), 0.1)
            p[f'upperarm{s}']['rot'] = [K(-0.3, -2.9, -1.5, -1.52, -0.6, -0.3), 0, sg * K(0.22, -0.15, -0.3, -0.3, 0.1, 0.22)]
            p[f'forearm{s}']['rot'][0] = K(-0.35, -0.9, -0.05, -0.1, -0.4, -0.35)
        return plant(p)

    rig.author = lambda: (rig.clip('walk', 48, walk), rig.clip('attack', 24, attack), rig.clip('idle', 48, idle))
    return rig


# =============================================================================================== build everything
BUILDERS = {
    'zombie': zombie,
    'brute': brute,
    'crawler': crawler,
    'hound': hound,
    'wraith': wraith,
}

if __name__ == '__main__':
    import json, time, sys
    o = parse_args()
    only = sys.argv[sys.argv.index('--only') + 1].split(',') if '--only' in sys.argv else None      # --only hound,wraith: rebuild just these
    meta = {'slots': UNDEAD_SLOTS, 'fps': FPS_, 'res': RES, 'types': {}}
    if only:
        with open(os.path.join(o['out'], 'undead.json')) as fh:
            meta['types'] = json.load(fh)['types']
    for tname, build in BUILDERS.items():
        if only and tname not in only:
            continue
        for lod in o['lods']:
            t0 = time.time()
            rig = build(lod)
            rig.build(1)
            rig.author()
            meta['types'][tname] = dict(vs=rig.vs, clips=rig.clip_frames, parts=[p.name for p in rig.parts])
            rig.export(o['out'], f'{tname}.l{lod}', save_blend=(os.path.join(o['blend'], f'{tname}.l{lod}.blend') if o['blend'] else None))
            print(f'{tname} LOD {lod}: res {RES[tname][lod]*100:.1f} cm, {sum(p.voxels for p in rig.parts)} voxels, {time.time()-t0:.1f}s')
    with open(os.path.join(o['out'], 'undead.json'), 'w') as fh:
        json.dump(meta, fh, indent=1)
    print('done')
