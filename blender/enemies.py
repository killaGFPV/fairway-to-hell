"""
The undead, sculpted and animated in Blender at high resolution.

  blender -b --factory-startup -P blender/enemies.py -- --out public/models --lods 0,1,2 --blend blender/src

The zombie golfer follows the pixel-art reference: bright green skin, grey quiff over dark hair, wide googly eyes, a red open mouth,
a torn white shirt over a red waistband, ragged khaki trousers, big tan boots, bandaged hands and a golf club held up ready to swing.
The fairway brute is the same body, bigger, horned, with a furnace in its chest. Also: crawler, hellhound, caddie wraith.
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
RES = {'zombie': {0: 0.0145, 1: 0.026, 2: 0.05}, 'brute': {0: 0.0195, 1: 0.035, 2: 0.065}, 'crawler': {0: 0.0145, 1: 0.026, 2: 0.05},
       'hound': {0: 0.015, 1: 0.027, 2: 0.052}, 'wraith': {0: 0.016, 1: 0.03, 2: 0.055}}
FPS_ = 24


def ragged(P, y0, amp, scale, seed=0):
    """A jagged horizontal boundary height (torn hems and cuffs)."""
    return y0 + amp * (vnoise((P[0], P[1] * 0, P[2]), scale, seed) - 0.5) * 2


# =============================================================================================== humanoid zombie
def humanoid(name, k, lod, brute=False, seed=100):
    res = RES[name][lod] / k                      # voxel size in the unit-sized sculpt; the whole part is scaled by k when meshed
    rig = Rig(name, k)
    rig.joint('root', None)
    rig.joint('hips', 'root', (0, 0.80, 0))
    for side, x in (('L', 0.105), ('R', -0.105)):
        rig.joint(f'thigh{side}', 'hips', (x, 0, 0))
        rig.joint(f'shin{side}', f'thigh{side}', (0, -0.40, 0))
        rig.joint(f'foot{side}', f'shin{side}', (0, -0.31, 0))
    rig.joint('torso', 'hips')
    rig.joint('head', 'torso', (0, 0.62, 0))
    for side, x in (('L', 0.235), ('R', -0.235)):
        rig.joint(f'upperarm{side}', 'torso', (x, 0.51, 0))
        rig.joint(f'forearm{side}', f'upperarm{side}', (0, -0.29, 0))

    def mk(nm, joint, bounds, sd):
        return Sculpt(nm, joint, res, bounds, seed=sd, scale=k)

    for i, side in enumerate('LR'):
        sgn = 1 if i == 0 else -1
        sd = seed + i * 10
        # ---- thigh: ragged khaki trousers over green legs
        p = mk(f'm_thigh{side}', f'thigh{side}', ((-0.15, -0.44, -0.15), (0.15, 0.13, 0.15)), sd + 1)
        P = p.P
        leg = smin(capsule(P, (0, 0.02, 0), (0, -0.40, 0.0), 0.076, 0.052), sphere(P, (0, -0.40, 0.0), 0.05), 0.02)
        p.fill(leg, Z['skin'], jit=0.04)
        hem = ragged(P, -0.27 if side == 'L' else -0.33, 0.06, 9, sd)
        pants = np.where((capsule(P, (0, 0.03, 0), (0, -0.36, 0.0), 0.098, 0.088) < 0) & (P[1] > hem), -1.0, 1.0)
        p.fill(pants, Z['pants'], jit=0.04)
        p.texture(p.slot == Z['pants'], 14, 0.1, sd)
        p.paint((sgn * P[0] > 0.085) & (np.abs(P[2]) < 0.012) & (p.slot == Z['pants']), slot=Z['pants_dark'])       # outer seam
        p.paint(sphere(P, (sgn * 0.06, -0.13, 0.075), 0.038), slot=Z['skin_rot'])   # a tear
        p.speckle(p.slot == Z['pants'], 0.04, slot=Z['blood'])
        p.speckle(p.slot == Z['skin'], 0.2, slot=Z['skin_rot'])
        if side == 'L':
            p.fill(capsule(P, (0.02, -0.38, 0.045), (0.02, -0.43, 0.045), 0.012), Z['bone'])
        p.grain()
        rig.add(p)
        # ---- shin: bare, with bandage wraps on one leg
        p = mk(f'm_shin{side}', f'shin{side}', ((-0.1, -0.35, -0.12), (0.1, 0.07, 0.1)), sd + 2)
        P = p.P
        shin = smin(capsule(P, (0, 0, 0), (0, -0.30, 0.0), 0.05, 0.036), ellipsoid(P, (0, -0.1, -0.02), (0.052, 0.1, 0.058)), 0.03)
        p.fill(smin(shin, sphere(P, (0, -0.31, 0), 0.042), 0.02), Z['skin'], jit=0.05)
        p.speckle(p.slot == Z['skin'], 0.22, slot=Z['skin_rot'])
        if side == 'R':
            wrap = np.where((capsule(P, (0, -0.1, 0), (0, -0.22, 0), 0.058) < 0) & (np.abs(P[0]) < 0.07), -1.0, 1.0)
            p.fill(wrap, Z['bandage'], jit=0.03)
            p.paint(np.sin((P[1] + 0.5 * P[2]) * 120) > 0.2, f=0.8)
        else:
            p.fill(capsule(P, (0.015, -0.06, 0.04), (0.015, -0.16, 0.043), 0.011), Z['bone'])
            p.fill(capsule(P, (0.015, -0.06, 0.04), (-0.005, -0.06, 0.04), 0.012), Z['bone'])
        p.grain()
        rig.add(p)
        # ---- boot: big, tan, scuffed
        p = mk(f'm_foot{side}', f'foot{side}', ((-0.09, -0.12, -0.14), (0.09, 0.05, 0.28)), sd + 3)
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
        if side == 'L':
            p.carve(ellipsoid(P, (0.0, -0.05, 0.215), (0.03, 0.03, 0.03)))                                                 # a split toe
            p.fill(capsule(P, (0.0, -0.065, 0.17), (0.0, -0.065, 0.235), 0.017), Z['bone'])
        p.grain()
        rig.add(p)

    # ---- torso: torn white shirt, bare belly, red waistband, ribs showing
    p = mk('m_torso', 'torso', ((-0.32, -0.1, -0.2), (0.32, 0.75, 0.21)), seed + 20)
    P = p.P
    body = smin(ellipsoid(P, (0, 0.0, 0), (0.165, 0.11, 0.105)), ellipsoid(P, (0, 0.17, -0.005), (0.145, 0.15, 0.095)), 0.05)
    body = smin(body, ellipsoid(P, (0, 0.34, 0), (0.18, 0.14, 0.11)), 0.05)
    body = smin(body, ellipsoid(P, (0, 0.46, 0.005), (0.2, 0.14, 0.115)), 0.05)
    body = smin(body, capsule(P, (-0.19, 0.54, 0), (0.19, 0.54, 0), 0.07), 0.05)
    p.fill(body, Z['skin'], jit=0.04)
    p.paint(P[1] < 0.05, slot=Z['pants'])
    p.paint((P[1] >= 0.05) & (P[1] < 0.115), slot=Z['belt'])
    hemy = ragged(P, 0.235, 0.05, 8, seed)
    shirt = (P[1] > hemy) & p.occ
    p.paint(shirt, slot=Z['shirt'], jit=0.03)
    p.texture(p.slot == Z['shirt'], 11, 0.07, seed)
    p.paint(ellipsoid(P, (0.09, 0.37, 0.1), (0.07, 0.09, 0.06)), slot=Z['skin_rot'])                        # torn open chest
    for j in range(3):
        p.fill(capsule(P, (0.03, 0.33 + j * 0.045, 0.108), (0.15, 0.345 + j * 0.045, 0.085), 0.0085), Z['bone'])   # ribs
    p.paint(ellipsoid(P, (-0.1, 0.18, 0.09), (0.06, 0.04, 0.06)), slot=Z['skin_rot'])
    p.speckle(p.slot == Z['shirt'], 0.06, slot=Z['blood'])
    p.paint(ellipsoid(P, (-0.06, 0.42, 0.11), (0.07, 0.06, 0.05)), slot=Z['blood'], jit=0.05)               # a stain
    p.fill(union(ellipsoid(P, (0.075, 0.585, 0.04), (0.055, 0.03, 0.05)), ellipsoid(P, (-0.075, 0.585, 0.04), (0.055, 0.03, 0.05))), Z['shirt'])   # collar flaps
    p.paint(P[1] > 0.575, f=0.92)
    p.fill(capsule(P, (0, 0.55, 0), (0, 0.69, 0.0), 0.052, 0.05), Z['skin'], jit=0.04)                      # neck
    if brute:
        p.paint(ellipsoid(P, (0, 0.4, 0.1), (0.09, 0.11, 0.05)), slot=Z['ember'], glow=0.95)
        for sx in (-1, 1):
            p.fill(capsule(P, (sx * 0.2, 0.58, 0.0), (sx * 0.3, 0.72, 0.0), 0.04, 0.008), Z['bone'])
    p.grain()
    rig.add(p)

    # ---- head: big, with googly eyes, a red open mouth and a grey quiff
    p = mk('m_head', 'head', ((-0.19, -0.05, -0.19), (0.19, 0.42, 0.24)), seed + 30)
    P = p.P
    skull = smin(ellipsoid(P, (0, 0.15, -0.005), (0.112, 0.128, 0.115)), ellipsoid(P, (0, 0.07, 0.04), (0.085, 0.075, 0.085)), 0.05)
    skull = smin(skull, ellipsoid(P, (0, 0.04, 0.06), (0.06, 0.04, 0.06)), 0.03)
    head = union(skull, ellipsoid(P, (0, 0.105, 0.118), (0.02, 0.03, 0.02)),
                 ellipsoid(P, (0.114, 0.13, -0.008), (0.014, 0.042, 0.03)), ellipsoid(P, (-0.114, 0.13, -0.008), (0.014, 0.042, 0.03)))
    p.fill(head, Z['skin'], jit=0.04)
    p.speckle(vnoise(P, 18, seed) > 0.7, 0.8, slot=Z['skin_rot'])
    if not brute:
        hair_top = np.where((ellipsoid(P, (0, 0.205, -0.01), (0.125, 0.115, 0.125)) < 0) & (P[1] > 0.175) & (P[2] < 0.1), -1.0, 1.0)
        p.fill(hair_top, Z['hair'], jit=0.06)
        p.fill(ellipsoid(P, (0, 0.285, 0.05), (0.06, 0.045, 0.085)), Z['hair'], f=1.05, jit=0.05)                    # quiff
        p.fill(ellipsoid(P, (0, 0.30, 0.0), (0.045, 0.04, 0.07)), Z['hair'], f=1.1, jit=0.05)
        side = np.where((ellipsoid(P, (0, 0.15, -0.005), (0.121, 0.136, 0.123)) < 0) & ((np.abs(P[0]) > 0.088) | (P[2] < -0.03)) & (P[1] > 0.085) & (P[1] < 0.2), -1.0, 1.0)
        p.fill(side, Z['hair_dark'], jit=0.08)
    else:
        for sx in (-1, 1):
            p.fill(capsule(P, (sx * 0.08, 0.26, 0.0), (sx * 0.15, 0.36, -0.03), 0.026, 0.008), Z['bone'])            # horns
    for sx, (rx, ry, rz), (px, py, pz), pr in ((1, (0.035, 0.045, 0.022), (0.0, 0.0, 0.0), 0.0135), (-1, (0.04, 0.052, 0.025), (0.0, 0.0, 0.0), 0.0175)):
        c = (sx * 0.05, 0.165 - (0.007 if sx < 0 else 0), 0.1)
        p.fill(ellipsoid(P, c, (rx, ry, rz)), Z['eye_white'])
        p.fill(sphere(P, (c[0] - sx * 0.01, c[1] - 0.006, c[2] + rz * 0.85), pr), Z['pupil'])
    p.paint(capsule(P, (-0.095, 0.2, 0.09), (0.095, 0.2, 0.09), 0.012), mul=0.9)                           # brow shadow
    # mouth: a wide red open mouth with a dark inside and a few teeth
    p.paint(ellipsoid(P, (0, 0.048, 0.108), (0.068, 0.034, 0.05)), slot=Z['mouth'])
    p.carve(ellipsoid(P, (0, 0.046, 0.12), (0.05, 0.02, 0.03)))
    p.paint(ellipsoid(P, (0, 0.046, 0.102), (0.052, 0.022, 0.03)), slot=Z['mouth_dark'])
    for tx in (-0.03, -0.01, 0.012, 0.032):
        p.fill(rbox(P, (tx, 0.062, 0.108), (0.0085, 0.0095, 0.006), 0.003), Z['tooth'])
    p.fill(capsule(P, (0.05, 0.03, 0.105), (0.056, -0.02, 0.1), 0.0085, 0.006), Z['blood'])                  # a trickle from the corner
    p.grain(0.03)
    rig.add(p)

    # ---- arms: short white sleeves, green forearms, bandaged hands; the right hand holds a golf club
    for i, side in enumerate('LR'):
        sd = seed + 40 + i
        p = mk(f'm_upperarm{side}', f'upperarm{side}', ((-0.12, -0.35, -0.12), (0.12, 0.1, 0.12)), sd)
        P = p.P
        up = smin(capsule(P, (0, 0, 0), (0, -0.30, 0), 0.058, 0.047), sphere(P, (0, 0.0, 0), 0.062), 0.03)
        p.fill(smin(up, sphere(P, (0, -0.30, 0), 0.046), 0.02), Z['skin'], jit=0.04)
        sleeve = np.where((capsule(P, (0, 0.025, 0), (0, -0.19, 0), 0.07, 0.066) < 0) & (P[1] > ragged(P, -0.165, 0.035, 10, sd)), -1.0, 1.0)
        p.fill(sleeve, Z['shirt'], jit=0.03)
        p.texture(p.slot == Z['shirt'], 12, 0.06, sd)
        p.speckle(p.slot == Z['shirt'], 0.06, slot=Z['blood'])
        p.speckle(p.slot == Z['skin'], 0.2, slot=Z['skin_rot'])
        p.grain()
        rig.add(p)
        has_club = side == 'R' and not brute
        zmax = 0.98 if has_club else 0.2
        p = mk(f'm_forearm{side}', f'forearm{side}', ((-0.12, -0.5, -0.15), (0.12, 0.08, zmax)), sd + 5)
        P = p.P
        fa = smin(capsule(P, (0, 0, 0), (0, -0.25, 0.0), 0.047, 0.037), sphere(P, (0, 0.0, 0), 0.047), 0.02)
        p.fill(fa, Z['skin'], jit=0.04)
        p.speckle(p.slot == Z['skin'], 0.2, slot=Z['skin_rot'])
        if side == 'L':
            p.fill(capsule(P, (0.0, -0.1, 0.04), (0.0, -0.16, 0.043), 0.011), Z['bone'])
        wrapped = np.where((capsule(P, (0, -0.19, 0), (0, -0.25, 0), 0.054) < 0), -1.0, 1.0)
        p.fill(wrapped, Z['bandage'], jit=0.03)
        if has_club:
            fist = smin(rbox(P, (0, -0.305, 0.01), (0.043, 0.05, 0.047), 0.03), capsule(P, (0.0, -0.3, 0.05), (0.0, -0.33, 0.05), 0.04), 0.02)
            p.fill(fist, Z['bandage'], jit=0.04)
            p.paint(np.sin((P[1] + 0.7 * P[2]) * 150) > 0.2, f=0.8)
            p.fill(capsule(P, (0, -0.31, -0.12), (0, -0.31, 0.78), max(0.0125, res * 0.74)), Z['club_shaft'])                    # the club: shaft...
            p.fill(capsule(P, (0, -0.31, -0.12), (0, -0.31, 0.2), 0.0145), Z['club_grip'])
            hd = smin(rbox(P, (0, -0.36, 0.835), (0.018, 0.058, 0.045), 0.012), capsule(P, (0, -0.31, 0.78), (0, -0.345, 0.82), 0.013), 0.015)
            p.fill(hd, Z['club_head'])                                                                           # ...and a white head
            p.paint(P[1] < -0.395, f=0.85)
        else:
            hand = smin(rbox(P, (0, -0.31, 0.0), (0.04, 0.045, 0.04), 0.022), union(
                *[capsule(P, (x, -0.33, 0.015), (x * 1.5, -0.37, 0.095), 0.0105) for x in (-0.027, -0.009, 0.009, 0.027)]), 0.015)
            p.fill(hand, Z['bandage'], jit=0.04)
            p.paint(np.sin((P[1] + 0.7 * P[2]) * 150) > 0.2, f=0.8)
            for x in (-0.027, -0.009, 0.009, 0.027):
                p.fill(sphere(P, (x * 1.5, -0.372, 0.1), 0.009), Z['claw'])
        p.grain()
        rig.add(p)
    rig.author = lambda: humanoid_clips(rig, -1.0 if brute else -1.45, brute)
    return rig


def humanoid_clips(rig, raise_arms, brute=False):
    amp = 0.4 if brute else 0.55

    def walk(f):
        ph = 4 * math.pi * f / 48
        p = {'hips': {'pos': (0, abs(S(ph)) * 0.03 / rig.vs, 0)},
             'torso': {'rot': (0.12, 0, S(ph * 0.5) * 0.07)},
             'head': {'rot': (-0.05, 0, S(ph * 0.5 + 1) * 0.15)}}
        for i, side in enumerate('LR'):
            sgn = 1 if i == 0 else -1
            th = sgn * S(ph) * amp
            flex = 0.7 * max(0.0, -sgn * math.cos(ph))
            p[f'thigh{side}'] = {'rot': (th, 0, 0)}
            p[f'shin{side}'] = {'rot': (flex, 0, 0)}
            p[f'foot{side}'] = {'rot': (-(th + flex) * 0.8 + 0.1, 0, 0)}
            p[f'upperarm{side}'] = {'rot': (raise_arms + S(ph + (1 if i == 0 else 0)) * 0.12, 0, 0)}
            p[f'forearm{side}'] = {'rot': (-0.25 + S(ph + 2) * 0.1, 0, 0)}
        return p

    def attack(f):
        u = f / 24
        atk = S(u * math.pi) * 1.2
        p = {'torso': {'rot': (0.12 + atk * 0.3, 0, 0)}, 'head': {'rot': (-0.05 + atk * 0.1, 0, 0)}, 'hips': {'rot': (0, 0, 0)}}
        for side in 'LR':
            p[f'upperarm{side}'] = {'rot': (raise_arms - atk, 0, 0)}
            p[f'forearm{side}'] = {'rot': (-0.25 - atk * 0.4, 0, 0)}
            p[f'thigh{side}'] = {'rot': (0, 0, 0)}; p[f'shin{side}'] = {'rot': (0.05, 0, 0)}; p[f'foot{side}'] = {'rot': (0, 0, 0)}
        return p

    def idle(f):
        ph = 2 * math.pi * f / 48
        p = {'torso': {'rot': (0.12 + 0.015 * S(ph), 0, 0)}, 'head': {'rot': (-0.05, 0, S(ph) * 0.05)}, 'hips': {'pos': (0, S(ph) * 0.004 / rig.vs, 0)}}
        for i, side in enumerate('LR'):
            p[f'upperarm{side}'] = {'rot': (raise_arms + S(ph + i) * 0.05, 0, 0)}
            p[f'forearm{side}'] = {'rot': (-0.25 + S(ph + 2 + i) * 0.04, 0, 0)}
            p[f'thigh{side}'] = {'rot': (0, 0, 0)}; p[f'shin{side}'] = {'rot': (0.05, 0, 0)}; p[f'foot{side}'] = {'rot': (0, 0, 0)}
        return p

    rig.clip('walk', 48, walk); rig.clip('attack', 24, attack); rig.clip('idle', 48, idle)


# =============================================================================================== crawler
def crawler(lod):
    res = RES['crawler'][lod]
    rig = Rig('crawler', 1.0)
    rig.joint('root', None)
    rig.joint('body', 'root', (0, 0.24, 0))
    rig.joint('head', 'body', (0, 0.1, 0.5))
    rig.joint('armL', 'body', (0.22, 0.12, 0.34)); rig.joint('armR', 'body', (-0.22, 0.12, 0.34))
    p = Sculpt('m_body', 'body', res, ((-0.3, -0.26, -0.62), (0.3, 0.34, 0.5)), seed=201)
    P = p.P
    body = smin(ellipsoid(P, (0, 0.04, 0.26), (0.19, 0.17, 0.22)), ellipsoid(P, (0, 0.0, -0.05), (0.16, 0.14, 0.24)), 0.07)
    body = smin(body, ellipsoid(P, (0, -0.02, -0.34), (0.15, 0.12, 0.2)), 0.07)
    p.fill(body, Z['skin'], jit=0.04)
    shirt = (P[2] > ragged(P, 0.0, 0.06, 8, 3)) & p.occ & (P[1] > -0.06)
    p.paint(shirt, slot=Z['shirt'], jit=0.03)
    p.texture(p.slot == Z['shirt'], 11, 0.07)
    p.paint(P[2] < -0.12, slot=Z['pants'])
    p.paint((P[2] < -0.03) & (P[2] > -0.12), slot=Z['belt'])
    for j in range(5):
        p.fill(sphere(P, (0, 0.16 + 0.01, 0.05 + j * 0.1 - 0.15), 0.014), Z['bone'])                         # spine
    p.speckle(p.slot == Z['shirt'], 0.06, slot=Z['blood'])
    p.speckle(p.slot == Z['skin'], 0.18, slot=Z['skin_rot'])
    p.paint(ellipsoid(P, (0.1, 0.1, 0.2), (0.06, 0.06, 0.08)), slot=Z['skin_rot'])
    for sx in (-1, 1):                                                                                          # legs dragging behind
        p.fill(capsule(P, (sx * 0.08, -0.02, -0.4), (sx * 0.11, -0.12, -0.58), 0.06, 0.04), Z['pants'])
        p.fill(sphere(P, (sx * 0.11, -0.13, -0.6), 0.045), Z['shoe'])
    p.grain()
    rig.add(p)
    p = Sculpt('m_head', 'head', res, ((-0.17, -0.1, -0.15), (0.17, 0.3, 0.22)), seed=202, scale=0.85)
    P = p.P
    skull = smin(ellipsoid(P, (0, 0.08, 0.0), (0.112, 0.12, 0.115)), ellipsoid(P, (0, 0.0, 0.05), (0.085, 0.07, 0.09)), 0.05)
    p.fill(union(skull, ellipsoid(P, (0, 0.04, 0.118), (0.02, 0.03, 0.02))), Z['skin'], jit=0.04)
    hairy = np.where((ellipsoid(P, (0, 0.12, -0.01), (0.123, 0.115, 0.125)) < 0) & (P[1] > 0.1), -1.0, 1.0)
    p.fill(hairy, Z['hair'], jit=0.06)
    for sx in (-1, 1):
        p.fill(ellipsoid(P, (sx * 0.05, 0.07, 0.1), (0.036, 0.046, 0.023)), Z['eye_white'])
        p.fill(sphere(P, (sx * 0.044, 0.066, 0.12), 0.0155), Z['pupil'])
    p.paint(ellipsoid(P, (0, -0.02, 0.11), (0.066, 0.034, 0.05)), slot=Z['mouth'])
    p.carve(ellipsoid(P, (0, -0.022, 0.122), (0.048, 0.02, 0.03)))
    p.paint(ellipsoid(P, (0, -0.024, 0.104), (0.05, 0.022, 0.03)), slot=Z['mouth_dark'])
    p.speckle(p.slot == Z['skin'], 0.2, slot=Z['skin_rot'])
    p.grain(0.03)
    rig.add(p)
    for i, side in enumerate('LR'):
        p = Sculpt(f'm_arm{side}', f'arm{side}', res, ((-0.1, -0.6, -0.1), (0.1, 0.1, 0.16)), seed=210 + i)
        P = p.P
        arm = smin(capsule(P, (0, 0, 0), (0, -0.3, 0), 0.052, 0.04), capsule(P, (0, -0.3, 0), (0, -0.52, 0.0), 0.04, 0.032), 0.02)
        p.fill(arm, Z['skin'], jit=0.05)
        p.fill(capsule(P, (0, 0.02, 0), (0, -0.14, 0), 0.062), Z['shirt'])
        p.speckle(p.slot == Z['skin'], 0.2, slot=Z['skin_rot'])
        hand = smin(rbox(P, (0, -0.56, 0.01), (0.038, 0.045, 0.04), 0.02), union(*[capsule(P, (x, -0.58, 0.02), (x, -0.63, 0.09), 0.0105) for x in (-0.024, -0.008, 0.008, 0.024)]), 0.015)
        p.fill(hand, Z['bandage'], jit=0.04)
        p.paint(np.sin((P[1] + 0.7 * P[2]) * 150) > 0.2, f=0.8)
        for x in (-0.024, -0.008, 0.008, 0.024):
            p.fill(sphere(P, (x, -0.635, 0.092), 0.009), Z['claw'])
        p.grain()
        rig.add(p)

    def crawl(f):
        ph = 2 * math.pi * f / 24
        return {'body': {'rot': (0, 0, S(ph) * 0.12), 'pos': (0, abs(S(ph)) * 0.04, 0)},
                'armL': {'rot': (-1.2 + S(ph) * 0.8, 0, 0)}, 'armR': {'rot': (-1.2 - S(ph) * 0.8, 0, 0)}, 'head': {'rot': (S(ph * 2) * 0.05, 0, 0)}}

    def attack(f):
        u = f / 24; a = S(u * math.pi)
        return {'body': {'rot': (-0.4 * a, 0, 0)}, 'armL': {'rot': (-1.2 - 0.6 * a, 0, 0)}, 'armR': {'rot': (-1.2 - 0.6 * a, 0, 0)}, 'head': {'rot': (0.3 * a, 0, 0)}}

    def idle(f):
        ph = 2 * math.pi * f / 48
        return {'body': {'rot': (0, 0, S(ph) * 0.03)}, 'armL': {'rot': (-1.2 + S(ph) * 0.1, 0, 0)}, 'armR': {'rot': (-1.2 - S(ph) * 0.1, 0, 0)}, 'head': {'rot': (S(ph) * 0.05, 0, 0)}}

    rig.author = lambda: (rig.clip('walk', 24, crawl), rig.clip('attack', 24, attack), rig.clip('idle', 48, idle))
    return rig


# =============================================================================================== hellhound
def hound(lod):
    res = RES['hound'][lod]
    rig = Rig('hound', 1.0)
    rig.joint('root', None)
    rig.joint('body', 'root', (0, 0.52, 0))
    rig.joint('head', 'body', (0, 0.2, 0.46))
    rig.joint('tail', 'body', (0, 0.14, -0.5))
    legs = {'FL': (0.13, 0.5, 0.3), 'FR': (-0.13, 0.5, 0.3), 'BL': (0.13, 0.5, -0.3), 'BR': (-0.13, 0.5, -0.3)}
    for n, q in legs.items():
        rig.joint(f'leg{n}', 'root', q)
    p = Sculpt('m_body', 'body', res, ((-0.3, -0.34, -0.55), (0.3, 0.42, 0.5)), seed=301)
    P = p.P
    body = smin(ellipsoid(P, (0, 0.02, 0.2), (0.17, 0.2, 0.27)), ellipsoid(P, (0, 0.0, -0.2), (0.14, 0.17, 0.25)), 0.08)
    p.fill(body, Z['fur'], jit=0.08)
    p.texture(p.occ, 20, 0.15)
    p.speckle(p.occ, 0.12, slot=Z['fur_dark'])
    p.speckle(p.occ, 0.08, slot=Z['skin_rot'])
    for j in range(9):                                                                                         # burning spine
        z = 0.38 - j * 0.1
        p.fill(sphere(P, (0, 0.2 - 0.02 * abs(z - 0.1) * 2, z), 0.022), Z['ember'], glow=0.95)
    for z in (0.12, 0.22, 0.32):                                                                               # ribs showing
        for sx in (-1, 1):
            p.fill(capsule(P, (sx * 0.15, 0.06, z), (sx * 0.17, -0.06, z + 0.01), 0.011), Z['bone'])
    p.grain()
    rig.add(p)
    p = Sculpt('m_head', 'head', res, ((-0.16, -0.14, -0.14), (0.16, 0.24, 0.34)), seed=302)
    P = p.P
    skull = smin(ellipsoid(P, (0, 0.04, 0.0), (0.095, 0.095, 0.11)), ellipsoid(P, (0, -0.02, 0.17), (0.06, 0.05, 0.11)), 0.05)
    p.fill(skull, Z['fur'], jit=0.08)
    p.fill(ellipsoid(P, (0, -0.045, 0.2), (0.052, 0.015, 0.1)), Z['mouth_dark'])                               # open jaw
    p.fill(ellipsoid(P, (0, -0.085, 0.16), (0.04, 0.02, 0.08)), Z['fur_dark'])
    for sx in (-1, 1):
        for z in (0.13, 0.17, 0.21, 0.25):
            p.fill(capsule(P, (sx * 0.04, -0.03, z), (sx * 0.04, -0.07, z), 0.0075, 0.003), Z['tooth'])
        p.fill(sphere(P, (sx * 0.058, 0.07, 0.07), 0.017), Z['eye'], glow=1.0)
        p.fill(capsule(P, (sx * 0.06, 0.1, -0.02), (sx * 0.09, 0.2, -0.04), 0.03, 0.006), Z['fur_dark'])      # ears
    p.fill(sphere(P, (0, 0.0, 0.28), 0.02), Z['dark'])
    p.speckle(p.occ, 0.1, slot=Z['skin_rot'])
    p.grain()
    rig.add(p)
    p = Sculpt('m_tail', 'tail', res, ((-0.06, -0.1, -0.5), (0.06, 0.1, 0.06)), seed=303)
    P = p.P
    p.fill(capsule(P, (0, 0, 0), (0, 0.04, -0.42), 0.035, 0.012), Z['fur_dark'], jit=0.08)
    p.fill(sphere(P, (0, 0.045, -0.43), 0.02), Z['ember'], glow=0.7)
    rig.add(p)
    for n in legs:
        p = Sculpt(f'm_leg{n}', f'leg{n}', res, ((-0.09, -0.56, -0.1), (0.09, 0.08, 0.16)), seed=310)
        P = p.P
        leg = smin(capsule(P, (0, 0.0, 0), (0, -0.28, -0.03), 0.06, 0.036), capsule(P, (0, -0.28, -0.03), (0, -0.5, 0.01), 0.034, 0.028), 0.02)
        p.fill(leg, Z['fur_dark'], jit=0.08)
        p.fill(ellipsoid(P, (0, -0.525, 0.04), (0.04, 0.025, 0.07)), Z['fur_dark'])
        for x in (-0.02, 0.0, 0.02):
            p.fill(capsule(P, (x, -0.53, 0.09), (x, -0.545, 0.13), 0.008, 0.003), Z['claw'])
        p.speckle(p.occ, 0.1, slot=Z['skin_rot'])
        rig.add(p)

    def run(f):
        ph = 2 * math.pi * f / 24
        pz = {'body': {'rot': (S(ph * 2) * 0.05, 0, 0), 'pos': (0, abs(S(ph)) * 0.08, 0)}, 'head': {'rot': (S(ph * 2 + 1) * 0.06, 0, 0)}, 'tail': {'rot': (0, S(ph) * 0.4, 0)}}
        for n in legs:
            pz[f'leg{n}'] = {'rot': ((1 if n in ('FL', 'BR') else -1) * S(ph) * 0.9, 0, 0)}
        return pz

    def attack(f):
        u = f / 24; a = S(u * math.pi)
        pz = {'body': {'rot': (-0.35 * a, 0, 0)}, 'head': {'rot': (0.3 * a, 0, 0)}, 'tail': {'rot': (0, 0, 0)}}
        for n in legs:
            pz[f'leg{n}'] = {'rot': (-0.4 * a * (1 if n[0] == 'F' else -1), 0, 0)}
        return pz

    def idle(f):
        ph = 2 * math.pi * f / 48
        pz = {'body': {'rot': (S(ph) * 0.02, 0, 0), 'pos': (0, S(ph) * 0.01, 0)}, 'head': {'rot': (S(ph + 1) * 0.04, 0, 0)}, 'tail': {'rot': (0, S(ph * 2) * 0.5, 0)}}
        for n in legs:
            pz[f'leg{n}'] = {'rot': (0, 0, 0)}
        return pz

    rig.author = lambda: (rig.clip('walk', 24, run), rig.clip('attack', 24, attack), rig.clip('idle', 48, idle))
    return rig


# =============================================================================================== caddie wraith
def wraith(lod):
    res = RES['wraith'][lod]
    rig = Rig('wraith', 1.0)
    rig.joint('root', None)
    rig.joint('body', 'root', (0, 0, 0))
    rig.joint('head', 'body', (0, 1.86, 0))
    rig.joint('armL', 'body', (0.3, 1.55, 0.05)); rig.joint('armR', 'body', (-0.3, 1.55, 0.05))
    p = Sculpt('m_body', 'body', res, ((-0.62, 0.0, -0.5), (0.62, 1.95, 0.5)), seed=401)
    P = p.P
    t = np.clip((P[1] - 0.1) / 1.7, 0, 1)
    ang = np.arctan2(P[0], P[2])
    r = (0.15 + 0.36 * (1 - t) ** 1.4) * (1 + 0.07 * np.sin(ang * 7 + P[1] * 3))
    sdf = (np.sqrt((P[0] / (r * 1.0)) ** 2 + (P[2] / (r * 0.78)) ** 2) - 1) * 0.15
    sdf = np.maximum(sdf, np.maximum(P[1] - 1.78, ragged(P, 0.12, 0.13, 7, 1) - P[1]))
    p.fill(sdf, Z['cloak'], jit=0.06)
    p.paint(P[1] > 1.45, slot=Z['cloak_dark'])
    p.paint(P[1] < 0.5, glow=0.25)
    p.texture(p.occ, 9, 0.14)
    p.speckle(p.occ, 0.05, slot=Z['cloak_dark'])
    p.grain()
    rig.add(p)
    p = Sculpt('m_head', 'head', res, ((-0.25, -0.3, -0.25), (0.25, 0.3, 0.3)), seed=402)
    P = p.P
    hood = smin(ellipsoid(P, (0, 0.0, 0.0), (0.17, 0.22, 0.18)), ellipsoid(P, (0, -0.12, -0.04), (0.2, 0.18, 0.2)), 0.06)
    hood = np.maximum(hood, -ellipsoid(P, (0, -0.02, 0.15), (0.1, 0.13, 0.12)))                           # the dark opening
    p.fill(hood, Z['cloak_dark'], jit=0.05)
    p.fill(ellipsoid(P, (0, -0.02, 0.0), (0.1, 0.13, 0.1)), Z['dark'], f=0.5)
    for sx in (-1, 1):
        p.fill(sphere(P, (sx * 0.05, 0.0, 0.12), 0.02), Z['eye'], glow=1.0)
    p.fill(capsule(P, (-0.05, -0.1, 0.12), (0.05, -0.1, 0.12), 0.008), Z['bone'])
    p.grain(0.04)
    rig.add(p)
    for i, (side, sg) in enumerate((('L', 1), ('R', -1))):
        p = Sculpt(f'm_arm{side}', f'arm{side}', res, ((-0.3, -0.7, -0.2), (0.3, 0.12, 0.4)), seed=410 + i)
        P = p.P
        sleeve = smin(capsule(P, (0, 0, 0), (sg * 0.06, -0.45, 0.15), 0.07, 0.11), capsule(P, (sg * 0.06, -0.45, 0.15), (sg * 0.07, -0.62, 0.28), 0.1, 0.03), 0.05)
        p.fill(sleeve, Z['cloak'], jit=0.06)
        for x in (-0.03, -0.01, 0.01, 0.03):
            p.fill(capsule(P, (sg * 0.07 + x, -0.62, 0.28), (sg * 0.07 + x * 1.6, -0.68, 0.38), 0.009, 0.004), Z['bone'])
        p.texture(p.occ, 10, 0.12)
        rig.add(p)

    def float_(f):
        ph = 2 * math.pi * f / 48
        return {'body': {'rot': (0.15, 0, S(ph * 1.4) * 0.1), 'pos': (0, S(ph) * 0.15, 0)},
                'head': {'rot': (S(ph * 2) * 0.05, 0, 0)}, 'armL': {'rot': (S(ph * 2) * 0.12, 0, 0)}, 'armR': {'rot': (-S(ph * 2) * 0.12, 0, 0)}}

    def attack(f):
        u = f / 24; a = S(u * math.pi)
        return {'body': {'rot': (0.15 + 0.3 * a, 0, 0)}, 'head': {'rot': (0.2 * a, 0, 0)}, 'armL': {'rot': (-1.0 * a, 0, -0.3 * a)}, 'armR': {'rot': (-1.0 * a, 0, 0.3 * a)}}

    rig.author = lambda: (rig.clip('walk', 48, float_), rig.clip('attack', 24, attack), rig.clip('idle', 48, float_))
    return rig


# =============================================================================================== build everything
BUILDERS = {
    'zombie': lambda lod: humanoid('zombie', 1.0, lod),
    'brute': lambda lod: humanoid('brute', 1.45, lod, brute=True, seed=500),
    'crawler': crawler,
    'hound': hound,
    'wraith': wraith,
}

if __name__ == '__main__':
    import json, time
    o = parse_args()
    meta = {'slots': UNDEAD_SLOTS, 'fps': FPS_, 'res': RES, 'types': {}}
    for tname, build in BUILDERS.items():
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
