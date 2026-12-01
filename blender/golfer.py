"""
The golfer and his clubs, sculpted and animated in Blender at high resolution.

  blender -b --factory-startup -P blender/golfer.py -- --out public/models --lods 0,1,2 --blend blender/src

Modelled after the reference golfer: white cap, zip polo with trimmed short sleeves, belt, white knee-length shorts, bare legs,
white laced shoes, a glove on the lead hand. Shapes are signed-distance sculpts (spheres, capsules, rounded boxes, smooth unions)
sampled on a fine voxel grid (see sculpt.py), so he has real anatomy: calves, knuckles, a nose, ears, a cap with a curved brim.
Level of detail: the same sculpt re-sampled at 1.45 cm (LOD 0), 2.4 cm (LOD 1) and 4 cm (LOD 2) voxels.
Voxel colours are palette slots (see SLOTS); the game dresses him per look.

Rig (joints):  root > hips > { thighL > shinL > footL, thighR > shinR > footR,
  torso > { head, shoulders > arms > { armL, armR, club > clubhead } } }
Clips: swing_wood / swing_iron / swing_putter (backswing frames 0-24, follow-through 25-49, scrubbed by the game from the swing
meter), walk (24-frame loop), bash (19 frames), celebrate (12-frame loop).
"""
import math, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from voxlib import *
from sculpt import *

SLOTS = dict(polo=1, trim=2, zip=3, belt=4, buckle=5, shorts=6, cap=7, shoe=8, shoe_acc=9, glove=10, skin=11, hair=12, eye=13, mouth=14, dark=15, strap=16,
             bag=17, bag_trim=18, cover=19, metal=20, bstrap=21)
CLUB_SLOTS = dict(grip=1, shaft=2, head=3, crown=4, accent=5)
S = SLOTS

HIP_Y, THIGH, SHIN, FOOT_H = 12 * VS, 6 * VS, 4 * VS, 2 * VS
SHOULDER_LOCAL, ARM_LEN = 9 * VS, 10 * VS
BASH_TIME, BASH_IMPACT = 0.78, 0.36
UPPER, FORE = 0.29, 0.39            # upper arm (shoulder to elbow) and forearm+hand (elbow to the middle of the grip), metres
# drop = how far the sole of the head hangs below the end of the shaft, in voxel units (0.065 m): measured from the sculpted heads below
KINDS = {'wood': dict(L=17, drop=1.14, posture=0.45), 'iron': dict(L=15, drop=1.28, posture=0.6), 'putter': dict(L=14, drop=0.78, posture=0.95)}
LOD_RES = {0: 0.0145, 1: 0.024, 2: 0.04}          # golfer voxel size per level of detail (metres)
CLUB_RES = {0: 0.0065, 1: 0.0075, 2: 0.009}


def club_geometry(kind):
    k = KINDS[kind]
    kb = 0.1 if kind == 'putter' else 0.13
    shoulder_y = HIP_Y - 0.9 * kb + SHOULDER_LOCAL * math.cos(k['posture'])
    rise = shoulder_y - k['drop'] * VS
    reach = ARM_LEN - 0.04 + k['L'] * VS
    run = math.sqrt(max(0.04, reach * reach - rise * rise))
    return dict(tilt=math.atan2(run, rise), standDist=run + SHOULDER_LOCAL * math.sin(k['posture']), **k)


# ------------------------------------------------------------------------------------------------ sculpting
def rig_joints():
    rig = Rig('golfer', VS)
    rig.joint('root', None)
    rig.joint('hips', 'root', (0, 12, 0))
    for side, x in (('L', 1.5), ('R', -1.5)):
        rig.joint(f'thigh{side}', 'hips', (x, 0, 0))
        rig.joint(f'shin{side}', f'thigh{side}', (0, -6, 0))
        rig.joint(f'foot{side}', f'shin{side}', (0, -4, 0))
    rig.joint('torso', 'hips')
    rig.joint('head', 'torso', (0, 11, 0))
    rig.joint('shoulders', 'torso', (0, 9, 0))
    rig.joint('arms', 'shoulders')
    rig.joint('armL', 'arms', (2.6, 0, 0.3), (0, 0, -0.26))
    rig.joint('armR', 'arms', (-2.6, 0, 0.3), (0, 0, 0.26))
    rig.joint('forearmL', 'armL', (0, -UPPER / VS, 0))                      # the elbows
    rig.joint('forearmR', 'armR', (0, -UPPER / VS, 0))
    rig.joint('club', 'arms', (0, -ARM_LEN / VS + 0.04 / VS, 0.3))
    rig.joint('clubhead', 'club', (0, -15, 0))
    return rig


def thigh(side, res):
    sgn = 1 if side == 'L' else -1
    p = Sculpt(f'm_thigh{side}', f'thigh{side}', res, ((-0.14, -0.43, -0.14), (0.14, 0.11, 0.14)), seed=11 if side == 'L' else 12)
    P = p.P
    leg = smin(capsule(P, (0, 0, 0), (0, -0.36, 0.004), 0.078, 0.062), sphere(P, (0, -0.39, 0.006), 0.058), 0.02)
    p.fill(smin(leg, sphere(P, (0, 0.0, -0.004), 0.085), 0.03), S['skin'], jit=0.03)
    shorts = capsule(P, (0, 0.03, -0.004), (0, -0.305, 0.0), 0.091, 0.097)
    p.fill(shorts, S['shorts'], jit=0.02)
    p.paint(np.abs(P[1] + 0.29) < 0.014, f=0.86)                                         # darker hem
    p.paint((sgn * P[0] > 0.082) & (np.abs(P[2]) < 0.012) & (P[1] > -0.3), f=0.9)        # outer seam
    p.paint((P[2] > 0.088) & (np.abs(P[0] - sgn * 0.03) < 0.007) & (P[1] > -0.1) & (P[1] < 0.0), f=0.84)   # pocket slit
    p.texture(p.slot == S['shorts'], 16, 0.05)
    p.texture(p.slot == S['skin'], 26, 0.06)
    p.grain()
    return p


def shin(side, res):
    p = Sculpt(f'm_shin{side}', f'shin{side}', res, ((-0.09, -0.31, -0.11), (0.09, 0.07, 0.1)), seed=13)
    P = p.P
    leg = smin(capsule(P, (0, 0, 0), (0, -0.25, 0.0), 0.056, 0.040), ellipsoid(P, (0, -0.085, -0.02), (0.058, 0.092, 0.064)), 0.03)
    p.fill(smin(leg, union(sphere(P, (0, 0.0, 0.004), 0.058), sphere(P, (0, -0.262, 0.0), 0.046)), 0.02), S['skin'], jit=0.04)
    p.paint(ellipsoid(P, (0, -0.07, -0.025), (0.034, 0.07, 0.05)), mul=1.06)               # calf muscle highlight
    p.fill(capsule(P, (0, -0.17, 0), (0, -0.263, 0), 0.047), S['shoe'], jit=0.02)          # ankle sock
    p.paint((np.mod(np.floor((P[1] + 0.17) / 0.014), 2) == 0) & (P[1] < -0.17), f=0.93)    # ribbing
    p.texture(p.slot == S['skin'], 30, 0.06)
    p.grain()
    return p


def foot(side, res):
    p = Sculpt(f'm_foot{side}', f'foot{side}', res, ((-0.08, -0.145, -0.12), (0.08, 0.025, 0.25)), seed=14)
    P = p.P
    shoe = smin(rbox(P, (0, -0.072, 0.05), (0.047, 0.05, 0.13), 0.03), ellipsoid(P, (0, -0.078, 0.145), (0.05, 0.05, 0.075)), 0.04)
    shoe = smin(shoe, ellipsoid(P, (0, -0.06, -0.055), (0.046, 0.055, 0.05)), 0.03)
    p.fill(shoe, S['shoe'], jit=0.02)
    p.carve(capsule(P, (0, 0.01, -0.006), (0, -0.045, -0.006), 0.04))                       # opening for the ankle
    p.fill(rbox(P, (0, -0.125, 0.05), (0.05, 0.012, 0.145), 0.011), S['shoe_acc'], f=0.72)  # sole
    p.paint((P[2] > 0.125) & (P[1] > -0.112), slot=S['shoe_acc'])                            # toe cap
    p.paint((P[2] > 0.115) & (P[2] < 0.128) & (P[1] > -0.112), f=0.85)                       # toe-cap seam
    for i in range(5):                                                                       # laces
        z = -0.012 + i * 0.03
        y = -0.046 - 0.30 * (z + 0.02)
        p.fill(capsule(P, (-0.03, y - 0.004, z), (0.03, y - 0.004, z), 0.0055), S['dark'])
    p.fill(sphere(P, (0, -0.025, -0.092), 0.014), S['shoe_acc'])                              # heel tab
    p.paint((np.abs(P[0]) > 0.04) & (P[1] > -0.11) & (P[1] < -0.04) & (P[2] > 0.0) & (P[2] < 0.1), f=0.93)
    p.grain()
    return p


def torso(res):
    p = Sculpt('m_torso', 'torso', res, ((-0.27, -0.1, -0.16), (0.27, 0.75, 0.17)), seed=15)
    P = p.P
    body = smin(ellipsoid(P, (0, 0.0, 0), (0.168, 0.115, 0.108)), ellipsoid(P, (0, 0.19, 0), (0.152, 0.17, 0.093)), 0.06)
    body = smin(body, ellipsoid(P, (0, 0.36, 0), (0.185, 0.14, 0.108)), 0.06)
    body = smin(body, ellipsoid(P, (0, 0.47, 0), (0.205, 0.15, 0.115)), 0.06)
    body = smin(body, capsule(P, (-0.178, 0.585, 0.0), (0.178, 0.585, 0.0), 0.068), 0.05)
    body = smin(body, capsule(P, (0, 0.60, 0), (0, 0.69, 0.004), 0.062, 0.05), 0.04)
    p.fill(body, S['polo'], jit=0.03)
    p.paint(P[1] < 0.047, slot=S['shorts'])                                                  # the shorts' waist
    p.paint((P[1] >= 0.047) & (P[1] < 0.088), slot=S['belt'], f=1.0)                        # belt
    p.fill(rbox(P, (0, 0.067, 0.112), (0.027, 0.02, 0.007), 0.004), S['buckle'], glow=0.1)   # buckle
    p.carve(rbox(P, (0, 0.067, 0.122), (0.014, 0.011, 0.008), 0.002))
    p.paint((P[1] >= 0.088) & (P[1] < 0.115), f=0.9)                                         # shirt tucked over the belt
    # quarter-zip placket, zip and pull
    plk = (P[2] > 0.07) & (np.abs(P[0]) < 0.03) & (P[1] > 0.43) & (P[1] < 0.645)
    p.paint(plk, slot=S['trim'])
    p.paint(plk & (np.abs(P[0]) < 0.007), slot=S['zip'])
    p.fill(sphere(P, (0, 0.445, 0.118), 0.008), S['dark'])
    # collar and neck
    p.fill(smin(capsule(P, (0, 0.625, 0.0), (0, 0.66, 0.0), 0.074, 0.07), ellipsoid(P, (0, 0.655, -0.02), (0.085, 0.03, 0.07)), 0.02), S['trim'])
    p.carve(capsule(P, (0, 0.63, 0.012), (0, 0.72, 0.012), 0.046))
    p.fill(capsule(P, (0, 0.60, 0.0), (0, 0.745, 0.004), 0.045, 0.043), S['skin'], jit=0.03)
    p.texture(p.slot == S['polo'], 12, 0.05)
    p.paint((np.abs(P[0]) > 0.14) & (P[1] > 0.52) & (P[1] < 0.6) & (np.abs(P[2]) < 0.012), mul=1.07)   # shoulder seam
    p.grain()
    return p


def head(res):
    p = Sculpt('m_head', 'head', res, ((-0.14, -0.03, -0.14), (0.14, 0.31, 0.2)), seed=16)
    P = p.P
    skull = smin(ellipsoid(P, (0, 0.125, -0.008), (0.084, 0.103, 0.098)), ellipsoid(P, (0, 0.07, 0.028), (0.07, 0.075, 0.075)), 0.04)
    skull = smin(skull, ellipsoid(P, (0, 0.042, 0.04), (0.052, 0.045, 0.055)), 0.03)
    skull = smin(skull, union(ellipsoid(P, (0.046, 0.085, 0.06), (0.03, 0.03, 0.03)), ellipsoid(P, (-0.046, 0.085, 0.06), (0.03, 0.03, 0.03))), 0.03)
    face = union(skull, ellipsoid(P, (0, 0.095, 0.095), (0.013, 0.024, 0.022)),                        # nose
                 ellipsoid(P, (0.086, 0.108, -0.006), (0.012, 0.03, 0.024)), ellipsoid(P, (-0.086, 0.108, -0.006), (0.012, 0.03, 0.024)),   # ears
                 capsule(P, (-0.052, 0.142, 0.083), (0.052, 0.142, 0.083), 0.011))                    # brow ridge
    p.fill(face, S['skin'], jit=0.025)
    for sx in (-1, 1):
        p.carve(sphere(P, (sx * 0.034, 0.124, 0.088), 0.0125))
        p.fill(sphere(P, (sx * 0.034, 0.124, 0.083), 0.0105), S['eye'])
        p.fill(capsule(P, (sx * 0.02, 0.154, 0.086), (sx * 0.05, 0.158, 0.079), 0.0065), S['hair'])      # eyebrows
    p.carve(ellipsoid(P, (0, 0.048, 0.096), (0.024, 0.0035, 0.012)))                                  # mouth
    p.paint(ellipsoid(P, (0, 0.048, 0.092), (0.026, 0.008, 0.014)), slot=S['mouth'])
    p.paint(ellipsoid(P, (0, 0.06, 0.095), (0.04, 0.02, 0.03)), mul=1.03)
    # short hair: the back and sides, under the cap
    hair = np.where((ellipsoid(P, (0, 0.125, -0.008), (0.092, 0.111, 0.106)) < 0) & ((P[2] < 0.03) | (np.abs(P[0]) > 0.074)) & (P[1] > 0.065) & (P[1] < 0.19), -1.0, 1.0)
    p.fill(hair, S['hair'], jit=0.06)
    # cap: dome, panels, button, curved brim
    dome = np.where((ellipsoid(P, (0, 0.152, -0.006), (0.094, 0.092, 0.109)) < 0) & (P[1] > 0.141), -1.0, 1.0)
    p.fill(dome, S['cap'])
    ang = np.arctan2(P[0], P[2] + 0.006)
    p.paint((np.abs(np.sin(3 * ang)) < 0.045) & (P[1] > 0.17) & (ellipsoid(P, (0, 0.152, -0.006), (0.094, 0.092, 0.109)) < 0), f=0.9)   # panel seams
    p.paint(np.abs(P[1] - 0.148) < 0.007, f=0.96)                                                       # band
    p.fill(sphere(P, (0, 0.243, -0.006), 0.011), S['cap'], f=0.92)
    Q = rot_x(P, (0, 0.14, 0.09), 0.2)
    p.fill(rbox(Q, (0, 0.139, 0.15), (0.077, 0.0055, 0.064), 0.004), S['cap'], f=0.94)
    p.paint((Q[1] < 0.1385) & (p.slot == S['cap']) & (P[2] > 0.07), f=0.78)                              # underside of the brim in shade
    p.fill(ellipsoid(P, (0, 0.19, 0.1), (0.016, 0.012, 0.01)), S['polo'])                                 # logo
    p.grain(0.025)
    return p


def arm_upper(side, res):
    p = Sculpt(f'm_arm{side}', f'arm{side}', res, ((-0.11, -0.36, -0.11), (0.11, 0.09, 0.11)), seed=17 if side == 'L' else 18)
    P = p.P
    a = smin(capsule(P, (0, 0, 0), (0, -UPPER, 0), 0.056, 0.046), sphere(P, (0, 0.0, 0), 0.06), 0.03)
    p.fill(smin(a, sphere(P, (0, -UPPER, 0), 0.046), 0.02), S['skin'], jit=0.03)
    p.fill(capsule(P, (0, 0.02, 0), (0, -0.19, 0), 0.062, 0.058), S['polo'], jit=0.03)                   # short sleeve
    p.fill(capsule(P, (0, -0.165, 0), (0, -0.2, 0), 0.06, 0.06), S['trim'])                              # trimmed cuff
    p.paint(ellipsoid(P, (0, -0.24, 0.015), (0.03, 0.05, 0.03)), mul=1.05)                               # biceps
    p.texture(p.slot == S['skin'], 26, 0.05)
    p.grain()
    return p


def arm_fore(side, res):
    glove = side == 'L'
    p = Sculpt(f'm_fore{side}', f'forearm{side}', res, ((-0.11, -0.52, -0.11), (0.11, 0.07, 0.12)), seed=27 if glove else 28)
    P = p.P
    a = smin(sphere(P, (0, 0, 0), 0.046), capsule(P, (0, 0, 0), (0, -0.34, 0.0), 0.045, 0.033), 0.02)
    p.fill(a, S['skin'], jit=0.03)
    p.paint(ellipsoid(P, (0, -0.12, 0.012), (0.03, 0.09, 0.03)), mul=1.05)                               # forearm muscle
    hand = smin(rbox(P, (0, -0.405, 0.012), (0.032, 0.046, 0.034), 0.02), union(
        *[capsule(P, (x, -0.385, 0.03), (x, -0.43, 0.052), 0.0095) for x in (-0.024, -0.008, 0.008, 0.024)]), 0.02)
    hand = smin(hand, capsule(P, (0.03 * (1 if glove else -1), -0.375, 0.022), (0.02 * (1 if glove else -1), -0.42, 0.05), 0.011), 0.02)
    p.fill(hand, S['glove'] if glove else S['skin'], jit=0.03)
    if glove:
        p.paint((P[1] < -0.34) & (P[1] > -0.36), slot=S['strap'])                                         # wrist strap
        p.paint((P[1] < -0.36) & (np.abs(np.mod(P[1] + 0.36, 0.025)) < 0.004) & (P[2] > 0.03), f=0.88)    # finger creases
    p.texture(p.slot == S['skin'], 26, 0.05)
    p.grain()
    return p

def golf_bag(res):
    """The golf bag he carries on his back: a tapered carry bag with a strap over the shoulder, pockets, and clubs poking out of the top
    (head-covered woods, iron heads, a putter). Part of the torso, so it leans with him; the game hides it while he stands over the ball
    and stands a copy of it on the ground beside him instead."""
    p = Sculpt('m_bag', 'torso', res, ((-0.22, -0.12, -0.5), (0.22, 1.1, 0.2)), seed=19)
    P = p.P
    B, T = np.array([0.0, 0.035, -0.205]), np.array([0.0, 0.80, -0.275])
    p.fill(capsule(P, B, T, 0.104, 0.113), S['bag'], jit=0.03)
    for y0 in (0.2, 0.43, 0.66):                                                          # trim bands
        yy = y0 + (P[2] + 0.2) * 0.0
        p.paint((np.abs(P[1] - y0) < 0.022) & p.occ, slot=S['bag_trim'])
    p.fill(ellipsoid(P, (0, 0.30, -0.115), (0.075, 0.12, 0.05)), S['bag_trim'], f=0.9)    # the big front pocket
    p.paint(ellipsoid(P, (0, 0.30, -0.115), (0.06, 0.1, 0.05)), f=1.08)
    p.fill(ellipsoid(P, (0.1, 0.2, -0.24), (0.04, 0.09, 0.06)), S['bag_trim'], f=0.85)    # side pocket
    p.fill(capsule(P, T + np.array([0, -0.02, 0]), T + np.array([0, 0.02, 0.0]), 0.12), S['bag_trim'])       # the rim
    p.carve(ellipsoid(P, (0.0, 0.83, -0.28), (0.085, 0.03, 0.085)))                      # the mouth of the bag
    p.fill(capsule(P, T + np.array([0, -0.05, 0]), T + np.array([0, 0.0, 0]), 0.085), S['dark'])
    clubs = [(-0.05, -0.03, 0.32, 'wood'), (0.0, -0.05, 0.36, 'wood'), (0.05, -0.02, 0.3, 'wood'), (-0.06, 0.03, 0.26, 'iron'), (-0.02, 0.05, 0.24, 'iron'),
             (0.03, 0.05, 0.27, 'iron'), (0.06, 0.03, 0.23, 'iron'), (-0.03, 0.0, 0.2, 'iron'), (0.0, 0.0, 0.4, 'putter')]
    for i, (dx, dz, up, kind) in enumerate(clubs):
        base = T + np.array([dx, 0.0, dz])
        top = base + np.array([dx * 0.9, up, dz * 0.9 + 0.05 * (i % 3 - 1)])
        p.fill(capsule(P, base - np.array([0, 0.1, 0]), top, max(0.0065, res * 0.74)), S['metal'])
        if kind == 'wood':
            p.fill(ellipsoid(P, top + np.array([0, 0.045, 0.0]), (0.036, 0.05, 0.036)), S['cover'])                  # head cover
            p.fill(capsule(P, top, top + np.array([0, 0.012, 0]), 0.02), S['bag_trim'])
        elif kind == 'iron':
            p.fill(rbox(P, top + np.array([0.012, 0.03, 0.0]), (0.012, 0.032, 0.034), 0.006), S['metal'], f=1.0 - 0.06 * (i % 2))
        else:
            p.fill(capsule(P, top, top + np.array([0, 0.0, 0.0]), 0.012), S['dark'])
            p.fill(rbox(P, top + np.array([0.0, 0.02, 0.0]), (0.012, 0.012, 0.045), 0.005), S['metal'])
    for pts in (((-0.115, 0.655, -0.17), (-0.135, 0.63, -0.02), (-0.11, 0.52, 0.12), (-0.04, 0.38, 0.1)),
                ((-0.04, 0.38, 0.1), (0.06, 0.2, -0.0), (0.1, 0.13, -0.15))):          # the strap: over the left shoulder, across the chest, back to the bag
        for a, b in zip(pts[:-1], pts[1:]):
            p.fill(capsule(P, a, b, 0.021), S['bstrap'])
    p.fill(rbox(P, (-0.04, 0.38, 0.105), (0.017, 0.012, 0.01), 0.004), S['buckle'], glow=0.1)
    p.grain()
    return p


def build_golfer(lod=0):
    res = LOD_RES[lod]
    rig = rig_joints()
    for side in 'LR':
        rig.add(thigh(side, res)); rig.add(shin(side, res)); rig.add(foot(side, res))
    rig.add(torso(res)); rig.add(head(res)); rig.add(golf_bag(res))
    for side in 'LR':
        rig.add(arm_upper(side, res)); rig.add(arm_fore(side, res))
    rig.author = lambda: animate(rig)
    return rig


# ------------------------------------------------------------------------------------------------ clubs
def build_clubs(lod=0):
    C = CLUB_SLOTS
    res = CLUB_RES[lod]
    rig = Rig('clubs', VS)
    rig.joint('root', None)
    for kind, k in KINDS.items():
        Lm = k['L'] * VS
        rig.joint(f'{kind}_shaft', 'root', (0, 0, 0))
        rig.joint(f'{kind}_head', 'root', (0, -k['L'], 0))
        s = Sculpt(f'm_{kind}_shaft', f'{kind}_shaft', res, ((-0.02, -Lm - 0.005, -0.02), (0.02, 0.05, 0.02)))
        P = s.P
        # (a shaft thinner than the voxel grid would vanish: voxel centres sit half a voxel off the axis, so the radius must reach them)
        rs = max(0.0042, res * 0.74)
        s.fill(capsule(P, (0, 0.045, 0), (0, -Lm, 0), rs), C['shaft'])
        s.fill(capsule(P, (0, 0.045, 0), (0, -0.24, 0), 0.0105, 0.0095), C['grip'])                      # grip
        s.fill(capsule(P, (0, -0.24, 0), (0, -0.252, 0), 0.0062), C['accent'])                           # ferrule
        s.paint(np.abs(np.mod(P[1] - 0.045, 0.02)) < 0.002, f=0.8)                                        # grip texture
        rig.add(s)
        h = Sculpt(f'm_{kind}_head', f'{kind}_head', res, ((-0.05, -0.1, -0.1), (0.14, 0.03, 0.1)))
        P = h.P
        if kind == 'wood':
            body = smin(rbox(P, (0.045, -0.04, 0.0), (0.062, 0.034, 0.058), 0.028), ellipsoid(P, (0.03, -0.04, -0.02), (0.07, 0.034, 0.06)), 0.03)
            h.fill(smin(body, capsule(P, (0, 0.0, 0), (0.015, -0.035, 0), 0.0085), 0.01), C['head'])
            h.paint(P[1] > -0.032, slot=C['crown'])                                                         # crown
            h.paint((P[0] > 0.095) & (np.abs(P[2]) < 0.05) & (P[1] < -0.015) & (P[1] > -0.062), slot=C['accent'], f=1.1)   # face plate
            h.paint((P[1] < -0.062), f=0.65)                                                               # sole
            h.paint((P[0] > 0.093) & (np.abs(np.mod(P[1] + 0.02, 0.009)) < 0.0012), f=0.8)                  # grooves
            h.fill(sphere(P, (0.04, -0.045, 0.048), 0.007), C['accent'], glow=0.4)
        elif kind == 'iron':
            blade = rbox(P, (0.012, -0.045, 0.0), (0.013, 0.038, 0.05), 0.008)
            h.fill(smin(blade, capsule(P, (0, 0.0, 0), (0.005, -0.04, 0.0), 0.0085), 0.012), C['head'])
            h.paint((P[0] > 0.012) & (P[1] > -0.03), slot=C['crown'])
            h.paint((P[0] > 0.016) & (np.abs(np.mod(P[1] + 0.02, 0.007)) < 0.001), f=0.78)                  # grooves
            h.paint(P[1] < -0.075, f=0.65)
            h.fill(rbox(P, (-0.004, -0.06, 0.0), (0.0035, 0.02, 0.035), 0.002), C['accent'])
        else:
            body = rbox(P, (0.025, -0.03, 0.0), (0.024, 0.021, 0.072), 0.012)
            h.fill(smin(body, capsule(P, (0, 0.0, 0), (0.01, -0.025, 0), 0.0085), 0.01), C['head'])
            h.paint(P[1] > -0.018, slot=C['crown'])
            h.fill(rbox(P, (0.03, -0.0095, 0.0), (0.003, 0.0012, 0.03), 0.001), C['accent'])                # sight line
            h.paint(P[1] < -0.045, f=0.65)
        rig.add(h)
    return rig


# ------------------------------------------------------------------------------------------------ animation
def solve_leg(fz, dy, foot_pitch):
    """Two-bone leg: ankle fz forward and dy below the hip. -> (thigh pitch, knee pitch, ankle pitch) about x (game space)."""
    D = max(0.12, min(math.hypot(fz, dy), THIGH + SHIN - 1e-4))
    delta = math.atan2(fz, dy)
    alpha = math.acos(max(-1, min(1, (THIGH ** 2 + D * D - SHIN ** 2) / (2 * THIGH * D))))
    beta = math.acos(max(-1, min(1, (SHIN ** 2 + D * D - THIGH ** 2) / (2 * SHIN * D))))
    a, b = delta + alpha, delta - beta
    return -a, a - b, b + foot_pitch


SHOULDER_POS = {'L': Vector((0.169, 0.0, 0.0195)), 'R': Vector((-0.169, 0.0, 0.0195))}     # shoulder joints, in the space of `arms`
GRIP0 = 0.61                                                                               # how far below the shoulders the club's grip hangs at address


def arm_ik(side, grip):
    """Both hands on the club: given the grip point (in `arms` space) solve the shoulder and elbow so the hand lands on it, with a
    natural outward elbow. -> (upper-arm quaternion, forearm quaternion), game space."""
    S0 = SHOULDER_POS[side]
    d = grip - S0
    D = min(d.length, UPPER + FORE - 1e-4)
    u = d.normalized()
    alpha = math.acos(max(-1.0, min(1.0, (UPPER * UPPER + D * D - FORE * FORE) / (2 * UPPER * D))))
    pole = Vector((1.0 if side == 'L' else -1.0, -0.15, -0.3))                              # elbows point out, a touch down and back
    n = (pole - u * pole.dot(u)).normalized()
    dir_up = u * math.cos(alpha) + n * math.sin(alpha)
    elbow = S0 + dir_up * UPPER
    dir_fo = (grip - elbow).normalized()
    down = Vector((0, -1, 0))
    q_up = down.rotation_difference(dir_up)
    q_fo = down.rotation_difference(q_up.inverted() @ dir_fo)
    return q_up, q_fo


def grip_arms(pose, shorten):
    """Add the arms to `pose`: hands on the grip, which is drawn `shorten` metres closer to the shoulders (elbows fold as it rises)."""
    pose['club'] = {'pos': (0, shorten / VS, 0)}
    for side, dy in (('L', 0.02), ('R', -0.04)):                                              # lead (left) hand above the trail hand
        q_up, q_fo = arm_ik(side, Vector((0.0, -GRIP0 + shorten + dy, 0.0195)))
        pose[f'arm{side}'] = {'quat': q_up}
        pose[f'forearm{side}'] = {'quat': q_fo}
    return pose


def body_pose(lean, twist, head_nod, outer_pitch, psi, knee_bend, stance=0.05, splay=0.1, stride=0.0, phase=0.0, lunge=0.0, tilt=0.0, club_L=15, flinch=0.0, shorten=None):
    hips_y = HIP_Y - knee_bend * 0.9
    pose = {
        'hips': {'rot': (0, twist * 0.45, 0), 'pos': (0, (hips_y - HIP_Y) / VS, lunge / VS)},
        'torso': {'rot': (lean - flinch, twist, 0)},
        'head': {'rot': (head_nod - lean * 0.6 + flinch * 0.7, -twist * 0.6, 0)},
        'shoulders': {'rot': (outer_pitch, 0, 0)},
        'arms': {'rot': (0, 0, psi)},
        'clubhead': {'rot': (tilt, 0, 0), 'pos': (0, -(club_L - 15), 0)},
    }
    for i, side in enumerate('LR'):
        sgn = 1 if i == 0 else -1
        fz, lift, pitch = stance, 0.0, 0.0
        if stride:
            p = phase + (0 if i == 0 else math.pi)
            fz = math.sin(p) * stride
            lift = max(0.0, math.cos(p)) * 0.13
            pitch = -0.3 * max(0.0, -math.cos(p)) + 0.25 * max(0.0, math.cos(p))
        if lunge:
            fz -= lunge * (0.25 if i == 0 else 1.0)
        a, k, an = solve_leg(fz, hips_y - FOOT_H - lift, pitch)
        pose[f'thigh{side}'] = {'rot': (a, 0, sgn * splay)}
        pose[f'shin{side}'] = {'rot': (k, 0, 0)}
        pose[f'foot{side}'] = {'rot': (an, 0, 0)}
    if shorten is not None:
        grip_arms(pose, shorten)
    return pose


def swing_pose(kind, b, th):
    g = club_geometry(kind)
    putt = kind == 'putter'
    amp = 0.8 if putt else 2.35
    psi = -amp * b + (0.7 if putt else 2.0) * th
    twist = 0.0 if putt else -0.95 * b + 1.15 * th
    knee = (0.1 if putt else 0.13) + 0.05 * b - 0.04 * th
    lean = g['posture'] - 0.12 * b + (0.0 if putt else -0.15 * th)
    if th > 0.3 and not putt:
        lean -= 0.25 * (th - 0.3)
    k = 0.25 if putt else 1.0
    shorten = k * (0.13 * b ** 1.3 + 0.12 * math.sin(math.pi * min(1.0, th) * 0.9) + 0.05 * th)       # elbows fold on the way up and at the finish
    return body_pose(lean, twist, 0.65 if putt else 0.25, -g['tilt'] - lean, psi, knee, stance=0.02 if putt else 0.07, tilt=g['tilt'], club_L=g['L'], shorten=shorten)


def walk_pose(fr):
    phi = 2 * math.pi * fr / 24
    lean = 0.2
    knee = 0.12 + 0.02 * math.cos(phi * 2)
    pose = body_pose(lean, math.sin(phi) * -0.2, 0.2, 0.0, 0.0, knee, stance=0.0, splay=0.02, stride=0.3, phase=phi, tilt=club_geometry('iron')['tilt'], club_L=15)
    pose['hips']['rot'] = (0, math.sin(phi) * 0.15, 0)
    # arms hang and swing against the legs (a left leg forward means the left arm back); the bag rides on his back
    pose['shoulders'] = {'rot': (0, 0, 0)}
    pose['armL'] = {'rot': (0.5 * math.sin(phi) + 0.08, 0, -0.07)}
    pose['armR'] = {'rot': (-0.5 * math.sin(phi) + 0.08, 0, 0.07)}
    pose['forearmL'] = {'rot': (-(0.35 + 0.3 * max(0.0, -math.sin(phi))), 0, 0)}     # the elbow bends more as the arm swings forward
    pose['forearmR'] = {'rot': (-(0.35 + 0.3 * max(0.0, math.sin(phi))), 0, 0)}
    pose['club'] = {'pos': (0, 0, 0)}
    return pose


def bash_pose(fr):
    t = min(fr / FPS, BASH_TIME)
    ease = lambda x: x * x * (3 - 2 * x)
    lerp = lambda a, b, u: a + (b - a) * u
    REST, TOP, DOWN = math.pi * 2 - 0.5, math.pi - 0.55, math.pi * 2 - 0.12
    if t < 0.26:
        u = ease(t / 0.26); theta = lerp(REST, TOP, u); tw = lerp(0, -0.55, u); ln = lerp(0.3, -0.18, u); kb = lerp(0.1, 0.13, u); lg = lerp(0, -0.08, u)
    elif t < BASH_IMPACT:
        u = ((t - 0.26) / (BASH_IMPACT - 0.26)) ** 3; theta = lerp(TOP, DOWN, u); tw = lerp(-0.55, 0.55, u); ln = lerp(-0.18, 0.62, u); kb = lerp(0.13, 0.19, u); lg = lerp(-0.08, 0.42, u)
    elif t < 0.5:
        u = (t - BASH_IMPACT) / (0.5 - BASH_IMPACT); theta = DOWN + math.sin(u * 30) * 0.03 * (1 - u); tw = 0.55; ln = 0.62; kb = 0.19; lg = 0.42
    else:
        u = ease(max(0.0, min(1.0, (t - 0.5) / (BASH_TIME - 0.5)))); theta = lerp(DOWN, REST, u); tw = lerp(0.55, 0, u); ln = lerp(0.62, 0.3, u); kb = lerp(0.19, 0.1, u); lg = lerp(0.42, 0, u)
    shorten = 0.11 * ease(min(1.0, t / 0.26)) * (1.0 if t < BASH_IMPACT else max(0.0, 1.0 - (t - BASH_IMPACT) / 0.3))
    return body_pose(ln, tw, 0.1, theta - ln, 0.0, kb, stance=0.05, splay=0.16, lunge=lg, tilt=club_geometry('iron')['tilt'], club_L=15, shorten=shorten)


def celebrate_pose(fr):
    phi = 2 * math.pi * fr / 12
    return body_pose(-0.1, 0.0, 0.2, 0.0, math.pi * 0.95 + math.sin(phi) * 0.15, 0.1 * abs(math.sin(phi / 2)), stance=0.05, tilt=club_geometry('iron')['tilt'], club_L=15, shorten=0.07 + 0.03 * math.sin(phi))


def animate(rig):
    for kind in KINDS:
        rig.clip(f'swing_{kind}', 49, lambda fr, kind=kind: swing_pose(kind, min(1.0, fr / 24) if fr <= 24 else 0.0, 0.0 if fr <= 24 else (fr - 25) / 24))
    rig.clip('walk', 24, walk_pose)
    rig.clip('bash', 19, bash_pose)
    rig.clip('celebrate', 12, celebrate_pose)


def meta():
    kinds = {k: club_geometry(k) for k in KINDS}
    return {
        'name': 'golfer', 'slots': SLOTS, 'clubSlots': CLUB_SLOTS, 'voxel': VS, 'lodRes': LOD_RES,
        'dims': dict(hipY=HIP_Y, thigh=THIGH, shin=SHIN, foot=FOOT_H, shoulder=SHOULDER_LOCAL, arm=ARM_LEN),
        'kinds': kinds,
        'clips': {
            **{f'swing_{k}': dict(frames=49, top=24, follow=25, fps=FPS, loop=False) for k in KINDS},
            'walk': dict(frames=24, fps=FPS, loop=True), 'bash': dict(frames=19, fps=FPS, loop=False), 'celebrate': dict(frames=12, fps=FPS, loop=True),
        },
    }


if __name__ == '__main__':
    import time
    o = parse_args()
    m = meta()
    for lod in o['lods']:
        t0 = time.time()
        rig = build_golfer(lod).build(1)
        rig.author()
        verts = 0
        rig.export(o['out'], f'golfer.l{lod}', meta=m if lod == o['lods'][0] else None, save_blend=(os.path.join(o['blend'], f'golfer.l{lod}.blend') if o['blend'] else None))
        print(f'golfer LOD {lod}: res {LOD_RES[lod]*100:.2f} cm, {sum(p.voxels for p in rig.parts)} voxels, {time.time()-t0:.1f}s')
        clubs = build_clubs(lod).build(1)
        clubs.export(o['out'], f'clubs.l{lod}', save_blend=(os.path.join(o['blend'], 'clubs.blend') if o['blend'] and lod == o['lods'][0] else None))
    print('done')
