"""
The golfer and his clubs, sculpted and animated in Blender at high resolution.

  blender -b --factory-startup -P blender/golfer.py -- --out public/models --lods 0,1,2 --blend blender/src

Modelled after the reference golfer: white cap with a curved brim, sky-blue quarter-zip polo with a collar and trimmed sleeves,
belt, white knee-length shorts, bare legs, low socks, white laced golf shoes, a glove on the lead hand, a stand bag on his back.
Shapes are signed-distance sculpts (spheres, capsules, rounded boxes, smooth unions) sampled on a fine voxel grid (see sculpt.py).
Level of detail: the same sculpt re-sampled at 1.45 cm (LOD 0), 2.4 cm (LOD 1) and 4 cm (LOD 2) voxels.
Voxel colours are palette slots (see SLOTS); the game dresses him per look (src/looks.js), so every detail is a slot + brightness.

Rig (joints):  root > hips > { thighL > shinL > footL, thighR > shinR > footR, pelvis,
  torso > { head, bag, shoulders > arms > { armL > forearmL, armR > forearmR, club > clubhead } } }
  pelvis (belt, seat of the shorts) turns over the planted legs independently of the chest, so the swing can lead with the hips.
  The arms are solved by IK every frame: shoulder sockets stay on the chest, both fists close on the grip of a club whose wrists
  hinge, elbows point down. The forearm's twist is chosen so the shaft runs through the fist the way it is sculpted.
Clips: swing_wood / swing_iron / swing_putter (backswing frames 0-24, follow-through 25-49, scrubbed by the game from the swing
meter; the downswing is the backswing played in reverse), walk (24-frame loop), bash (19 frames), celebrate (12-frame loop).
"""
import math, os, sys
from functools import lru_cache
import numpy as np
from mathutils import Euler, Matrix, Quaternion, Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from voxlib import *
from sculpt import *

SLOTS = dict(polo=1, trim=2, zip=3, belt=4, buckle=5, shorts=6, cap=7, shoe=8, shoe_acc=9, glove=10, skin=11, hair=12, eye=13, mouth=14, dark=15, strap=16,
             bag=17, bag_trim=18, cover=19, metal=20, bstrap=21)
CLUB_SLOTS = dict(grip=1, shaft=2, head=3, crown=4, accent=5)
S = SLOTS

HIP_Y, THIGH, SHIN, FOOT_H = 12 * VS, 0.36, 0.29, 2 * VS          # hip socket height, thigh, shin, ankle height (the game's foot IK uses these)
SHOULDER_LOCAL, ARM_LEN = 9 * VS, 10 * VS
BASH_TIME, BASH_IMPACT = 0.78, 0.36
UPPER, FORE, HZ = 0.29, 0.405, 0.012    # upper arm (shoulder to elbow); elbow to the middle of the fist; the fist sits HZ in front of the forearm axis
GL, GR = 0.05, 0.12                     # where the lead / trail fist hold the grip, metres down from the butt of the club
SOCK = 0.178                            # shoulder sockets: +-SOCK across, at the shoulders joint height
# per club kind: L shaft length (voxels), posture the forward bend from the hips; the address: stance half the distance between the feet,
# flare how far the lead / trail toes turn out, fz the feet ahead of the hips, ball / hands how far toward the target the ball / the hands
# are from the middle of the stance, roll the spine's tilt away from the target, drop the knee flex, hub hands to shoulders; the swing: top the arms' turn, wrist
# set, shoulder turn and hip turn at the top, shift the hips' move toward the target at impact, ahead how much further the hands lead the
# club head at impact than at address
KINDS = {'wood': dict(L=17, posture=0.5, stance=0.23, flare=(0.38, 0.2), fz=0.07, ball=0.13, hands=0.03, roll=0.13, drop=0.065, hub=0.66,
                      top=(-2.4, -2.1, -1.57, -0.78), shift=0.07, ahead=0.06),
         'iron': dict(L=15, posture=0.58, stance=0.19, flare=(0.36, 0.2), fz=0.07, ball=0.02, hands=0.05, roll=0.08, drop=0.06, hub=0.66,
                      top=(-2.25, -1.95, -1.5, -0.72), shift=0.07, ahead=0.09),
         'putter': dict(L=14, posture=0.92, stance=0.14, flare=(0.12, 0.12), fz=0.02, ball=0.0, hands=0.0, roll=0.06, drop=0.05, hub=0.64)}
LOD_RES = {0: 0.0145, 1: 0.024, 2: 0.04}          # golfer voxel size per level of detail (metres)
CLUB_RES = {0: 0.0065, 1: 0.0075, 2: 0.009}


def clamp(x, a=0.0, b=1.0):
    return a if x < a else b if x > b else x


def sstep(a, b, x):
    t = clamp((x - a) / (b - a))
    return t * t * (3 - 2 * t)


def lerp(a, b, u):
    return a + (b - a) * u


# ------------------------------------------------------------------------------------------------ sdf helpers
def frame(P, c, ex, ey, ez):
    """Coordinates of P in an orthonormal frame (ex, ey, ez) centred on c."""
    d = (P[0] - c[0], P[1] - c[1], P[2] - c[2])
    return tuple(d[0] * e[0] + d[1] * e[1] + d[2] * e[2] for e in (ex, ey, ez))


def torus_y(Q, R, r):
    """Torus around the local y axis (use with frame())."""
    q = np.sqrt(Q[0] ** 2 + Q[2] ** 2) - R
    return np.sqrt(q * q + Q[1] ** 2) - r


def dot_at(p, P, c, r=0.0):
    """A sphere that always catches at least one voxel centre, whatever the resolution (eyes, buttons, eyelets)."""
    return sphere(P, c, max(r, p.res * 0.9))


def shell(sdf, t):
    return np.abs(sdf + t) - t


def band(p, P, sdf, slot=None, f=None, mul=None, t=None):
    """Paint the outer layer of an existing surface where `sdf` (a volume) holds."""
    return p.paint(sdf, slot=slot, f=f, mul=mul)


def folds(p, mask, P, dirn, freq, amount, seed=0):
    """Cloth folds: soft brightness ridges running across `dirn`, broken up by noise."""
    s = P[0] * dirn[0] + P[1] * dirn[1] + P[2] * dirn[2]
    n = vnoise(P, 9.0, seed + 3)
    v = np.sin(s * freq + n * 5.0)
    p.paint(mask, mul=1 + amount * v * (0.4 + 0.6 * n))


# ------------------------------------------------------------------------------------------------ rig
def rig_joints():
    rig = Rig('golfer', VS)
    rig.joint('root', None)
    rig.joint('hips', 'root', (0, HIP_Y / VS, 0))
    for side, x in (('L', 1.5), ('R', -1.5)):
        rig.joint(f'thigh{side}', 'hips', (x, 0, 0))
        rig.joint(f'shin{side}', f'thigh{side}', (0, -THIGH / VS, 0))
        rig.joint(f'foot{side}', f'shin{side}', (0, -SHIN / VS, 0))
    rig.joint('torso', 'hips')
    rig.joint('head', 'torso', (0, 11, 0))
    rig.joint('shoulders', 'torso', (0, 9, 0))
    rig.joint('arms', 'shoulders')
    rig.joint('armL', 'arms', (2.6, 0, 0.3), (0, 0, 0.12))
    rig.joint('armR', 'arms', (-2.6, 0, 0.3), (0, 0, -0.12))
    rig.joint('forearmL', 'armL', (0, -UPPER / VS, 0))                      # the elbows
    rig.joint('forearmR', 'armR', (0, -UPPER / VS, 0))
    rig.joint('club', 'arms', (0, -ARM_LEN / VS + 0.04 / VS, 0.3))
    rig.joint('clubhead', 'club', (0, -15, 0))
    rig.joint('pelvis', 'hips')                                             # added: the belt line turns with the hips, not the chest
    rig.joint('bag', 'torso')                                               # added: the bag sways and bounces on his back
    return rig


JT = rig_joints().joints


# ------------------------------------------------------------------------------------------------ sculpting: legs
def thigh(side, res):
    sgn = 1 if side == 'L' else -1
    p = Sculpt(f'm_thigh{side}', f'thigh{side}', res, ((-0.14, -THIGH - 0.06, -0.14), (0.14, 0.12, 0.14)), seed=11 if side == 'L' else 12)
    P = p.P
    leg = smin(capsule(P, (0, 0, 0), (0, -THIGH + 0.03, 0.006), 0.074, 0.056), sphere(P, (0, -THIGH, 0.012), 0.052), 0.025)
    leg = smin(leg, ellipsoid(P, (sgn * 0.012, -0.2, 0.02), (0.06, 0.1, 0.06)), 0.03)                 # quads
    p.fill(smin(leg, sphere(P, (0, 0.0, -0.004), 0.082), 0.03), S['skin'], jit=0.03)
    # shorts leg: roomy, a little flared, a turned-up hem
    shorts = capsule(P, (sgn * 0.004, 0.04, -0.006), (sgn * 0.012, -0.235, 0.0), 0.09, 0.093)
    p.fill(shorts, S['shorts'], jit=0.015)
    p.fill(capsule(P, (sgn * 0.012, -0.225, 0.0), (sgn * 0.012, -0.245, 0.0), 0.097), S['shorts'], f=0.97)        # hem cuff
    p.paint(np.abs(P[1] + 0.219) < 0.005, f=0.8)                                                       # stitching line above the cuff
    p.paint((sgn * P[0] > 0.07) & (np.abs(P[2] - 0.004) < 0.009) & (P[1] > -0.25), mul=0.86)          # outer seam
    p.paint((-sgn * P[0] > 0.05) & (np.abs(P[2]) < 0.008) & (P[1] > -0.25), mul=0.9)                  # inner seam
    folds(p, (p.slot == S['shorts']) & (P[1] < 0.0), P, (sgn * 0.25, 0.95, 0.2), 70, 0.07, seed=sgn)
    p.paint((p.slot == S['shorts']) & (P[2] < -0.05), mul=0.95)                                        # back of the leg in shade
    p.texture(p.slot == S['skin'], 26, 0.05)
    p.paint((p.slot == S['skin']) & (P[1] > -0.27), mul=0.88)                                          # skin just under the hem: shadow
    p.grain(0.03)
    return p


def shin(side, res):
    p = Sculpt(f'm_shin{side}', f'shin{side}', res, ((-0.09, -SHIN - 0.05, -0.11), (0.09, 0.07, 0.1)), seed=13)
    P = p.P
    leg = smin(capsule(P, (0, 0, 0.006), (0, -SHIN + 0.02, 0.0), 0.05, 0.036), ellipsoid(P, (0, -0.095, -0.022), (0.054, 0.09, 0.056)), 0.03)
    leg = smin(leg, union(sphere(P, (0, 0.0, 0.012), 0.052), sphere(P, (0, -SHIN, 0.0), 0.043)), 0.02)
    p.fill(leg, S['skin'], jit=0.04)
    p.paint(ellipsoid(P, (0, -0.08, -0.03), (0.03, 0.06, 0.05)), mul=1.06)                             # calf highlight
    p.paint(ellipsoid(P, (0, -0.005, 0.055), (0.03, 0.025, 0.02)), mul=1.08)                           # kneecap
    p.paint(ellipsoid(P, (0, -0.15, 0.045), (0.012, 0.09, 0.02)), mul=0.95)                            # shin bone shadow line
    # low socks with a ribbed cuff
    p.fill(capsule(P, (0, -0.215, 0), (0, -SHIN - 0.01, 0), 0.043, 0.045), S['shoe'], f=0.97, jit=0.02)
    p.fill(capsule(P, (0, -0.208, 0), (0, -0.225, 0), 0.046), S['shoe'], f=1.0)
    p.paint((P[1] > -0.228) & (np.mod(np.arctan2(P[0], P[2]) * 8 / math.pi, 1.0) < 0.35) & (p.slot == S['shoe']), f=0.9)
    p.texture(p.slot == S['skin'], 30, 0.06)
    p.grain(0.03)
    return p


def foot(side, res):
    sgn = 1 if side == 'L' else -1
    p = Sculpt(f'm_foot{side}', f'foot{side}', res, ((-0.08, -0.145, -0.12), (0.08, 0.03, 0.26)), seed=14)
    P = p.P
    shoe = smin(rbox(P, (0, -0.085, 0.06), (0.046, 0.042, 0.125), 0.032), ellipsoid(P, (sgn * 0.004, -0.092, 0.155), (0.05, 0.04, 0.075)), 0.04)
    shoe = smin(shoe, ellipsoid(P, (0, -0.07, -0.045), (0.045, 0.055, 0.05)), 0.03)
    shoe = smin(shoe, capsule(P, (0, -0.05, 0.0), (0, -0.05, 0.08), 0.045, 0.04), 0.03)                 # instep
    p.fill(shoe, S['shoe'], jit=0.015)
    p.carve(capsule(P, (0, 0.02, -0.006), (0, -0.04, -0.006), 0.038))                                  # ankle opening
    p.fill(shell(capsule(P, (0, -0.032, -0.01), (0, -0.026, -0.01), 0.046), 0.008) * 1.0, S['shoe'], f=0.93)   # padded collar
    # sole with a welt, a little wider than the upper, and a darker tread
    sole = rbox(P, (0, -0.122, 0.058), (0.052, 0.011, 0.152), 0.012)
    p.fill(sole, S['shoe_acc'], f=0.9)
    p.paint(P[1] < -0.128, f=0.6)
    p.paint((np.abs(P[1] + 0.112) < 0.004) & (p.slot == S['shoe_acc']), f=1.1)                       # welt stitch
    # toe cap overlay + its seam, heel counter, side stripe
    p.paint((P[2] > 0.135) & (P[1] > -0.112) & (p.slot == S['shoe']), f=1.04)
    p.paint((np.abs(P[2] - 0.135 + 0.25 * np.abs(P[0])) < 0.006) & (P[1] > -0.112) & (p.slot == S['shoe']), f=0.82)
    p.paint((P[2] < -0.045) & (P[1] < -0.04) & (P[1] > -0.112), slot=S['shoe_acc'], f=0.95)
    stripe = (np.abs(P[0]) > 0.035) & (np.abs(P[1] + 0.07 + 0.12 * (P[2] - 0.05)) < 0.011) & (P[2] > -0.02) & (P[2] < 0.12)
    p.paint(stripe & (p.slot == S['shoe']), slot=S['shoe_acc'])
    # tongue and laces (white laces criss-crossing over a slightly darker tongue, dark eyelets)
    p.fill(rbox(rot_x(P, (0, -0.03, 0.04), -0.5), (0, -0.03, 0.04), (0.022, 0.006, 0.055), 0.005), S['shoe'], f=0.9)
    for i in range(4):
        z = 0.005 + i * 0.028
        y = -0.04 - 0.33 * (z - 0.005)
        p.fill(capsule(P, (-0.026, y - 0.004, z), (0.026, y - 0.004, z + 0.01), 0.0052), S['shoe'], f=1.12)
        for sx in (-1, 1):
            p.fill(dot_at(p, P, (sx * 0.03, y - 0.008, z + 0.004), 0.004), S['dark'])
    p.fill(sphere(P, (0, -0.02, -0.095), 0.013), S['shoe_acc'], f=1.05)                               # heel tab
    p.paint((np.abs(P[0]) > 0.042) & (P[1] > -0.105) & (P[1] < -0.05), mul=0.95)
    p.grain(0.025)
    return p


# ------------------------------------------------------------------------------------------------ sculpting: body
def pelvis(res):
    """The belt line and the seat of the shorts: rides on the hips joint (turns over the planted legs)."""
    p = Sculpt('m_pelvis', 'pelvis', res, ((-0.2, -0.13, -0.16), (0.2, 0.15, 0.16)), seed=21)
    P = p.P
    body = smin(ellipsoid(P, (0, 0.03, 0.0), (0.162, 0.1, 0.108)), ellipsoid(P, (0, -0.035, -0.035), (0.15, 0.085, 0.1)), 0.04)
    body = smin(body, ellipsoid(P, (0, 0.1, 0.005), (0.15, 0.06, 0.1)), 0.03)
    body = np.maximum(body, P[1] - 0.135)
    p.fill(body, S['shorts'], jit=0.015)
    p.paint(P[1] > 0.088, slot=S['polo'])                                                             # the polo bloused over the belt
    p.paint((P[1] > 0.088) & (np.abs(np.sin(np.arctan2(P[0], P[2]) * 9)) < 0.3), mul=0.88)            # tuck folds
    belt = np.maximum(ellipsoid(P, (0, 0.03, 0.0), (0.168, 0.106, 0.114)), np.abs(P[1] - 0.068) - 0.019)
    p.fill(belt, S['belt'])
    p.paint((np.abs(P[1] - 0.068) > 0.014) & (p.slot == S['belt']), f=0.8)                            # stitched edges
    for a in (-1.25, -0.55, 0.55, 1.25, math.pi):                                                     # belt loops
        x, z = math.sin(a) * 0.17, math.cos(a) * 0.116
        p.fill(rbox(P, (x, 0.068, z), (0.008 + 0.006 * abs(math.cos(a)), 0.024, 0.008 + 0.006 * abs(math.sin(a))), 0.003), S['shorts'], f=0.98)
    p.fill(rbox(P, (0, 0.068, 0.114), (0.026, 0.02, 0.007), 0.004), S['buckle'], glow=0.1)            # buckle
    p.carve(rbox(P, (0, 0.068, 0.124), (0.013, 0.01, 0.008), 0.002))
    p.fill(rbox(P, (0.004, 0.068, 0.116), (0.009, 0.004, 0.003), 0.001), S['belt'], f=0.7)           # tongue of the belt through the frame
    p.fill(rbox(P, (0.05, 0.068, 0.113), (0.025, 0.017, 0.004), 0.003), S['belt'], f=1.08)           # belt end
    sh = p.slot == S['shorts']
    p.paint(sh & (np.abs(P[0] - 0.006) < 0.006) & (P[2] > 0.07) & (P[1] < 0.045), mul=0.82)          # fly
    for sx in (-1, 1):
        p.paint(sh & (np.abs(sx * P[0] - 0.105 - 0.4 * (0.045 - P[1])) < 0.007) & (P[2] > 0.04) & (P[1] > -0.02), mul=0.78)   # front pockets
        p.paint(sh & (P[2] < -0.08) & (np.abs(sx * P[0] - 0.075) < 0.04) & (P[1] < 0.035) & (P[1] > -0.045), mul=0.94)       # back pockets
        p.paint(sh & (P[2] < -0.08) & (np.abs(sx * P[0] - 0.075) < 0.04) & (np.abs(P[1] - 0.035) < 0.006), mul=0.8)
    folds(p, sh, P, (0.0, 1.0, 0.3), 60, 0.05)
    p.grain(0.03)
    return p


def torso(res):
    p = Sculpt('m_torso', 'torso', res, ((-0.29, 0.04, -0.17), (0.29, 0.78, 0.18)), seed=15)
    P = p.P
    body = smin(ellipsoid(P, (0, 0.15, 0), (0.152, 0.13, 0.1)), ellipsoid(P, (0, 0.32, 0.004), (0.17, 0.16, 0.108)), 0.06)
    body = smin(body, ellipsoid(P, (0, 0.46, 0.004), (0.205, 0.15, 0.118)), 0.06)
    body = smin(body, union(ellipsoid(P, (0.072, 0.465, 0.07), (0.075, 0.055, 0.05)), ellipsoid(P, (-0.072, 0.465, 0.07), (0.075, 0.055, 0.05))), 0.03)   # chest
    body = smin(body, union(ellipsoid(P, (0.08, 0.47, -0.07), (0.07, 0.08, 0.05)), ellipsoid(P, (-0.08, 0.47, -0.07), (0.07, 0.08, 0.05))), 0.03)     # shoulder blades
    body = smin(body, capsule(P, (-0.19, 0.57, -0.006), (0.19, 0.57, -0.006), 0.07), 0.05)
    body = smin(body, capsule(P, (0, 0.6, -0.01), (0, 0.68, 0.0), 0.075, 0.055), 0.04)                # trapezius
    body = np.maximum(body, 0.075 - P[1])                                                             # tucked into the belt (m_pelvis)
    p.fill(body, S['polo'], jit=0.025)
    pol = p.slot == S['polo']
    # cloth: diagonal folds from the armpits to the waist, horizontal wrinkles where it blouses over the belt
    for sx in (-1, 1):
        folds(p, pol & (sx * P[0] > 0) & (P[1] < 0.45), P, (sx * 0.6, 0.8, 0.0), 75, 0.06, seed=4 + sx)
    p.paint(pol & (P[1] < 0.15), mul=1 + 0.06 * np.sin(P[1] * 230 + 4 * vnoise(P, 14, 2)))
    p.paint(pol & (np.abs(P[0]) > 0.15) & (P[1] < 0.42), mul=0.93)                                   # sides in shade
    p.paint(pol & (np.abs(np.abs(P[0]) - 0.175) < 0.008) & (P[1] > 0.5) & (P[2] > -0.03) & (P[2] < 0.03), mul=0.85)   # shoulder seams
    p.paint(pol & (np.abs(P[2]) < 0.008) & (np.abs(P[0]) > 0.12) & (P[1] < 0.5), mul=0.88)          # side seams
    # quarter-zip placket, zip and pull
    plk = (P[2] > 0.06) & (np.abs(P[0]) < 0.024) & (P[1] > 0.45) & (P[1] < 0.64)
    p.paint(plk, slot=S['trim'])
    p.paint(plk & (np.abs(P[0]) < 0.0075), slot=S['zip'])
    p.paint(plk & (np.abs(np.abs(P[0]) - 0.024) < 0.006), f=0.85)
    p.fill(rbox(P, (0, 0.6, 0.128), (0.007, 0.012, 0.005), 0.002), S['zip'], f=1.2)
    p.fill(dot_at(p, P, (0, 0.585, 0.13), 0.004), S['dark'])
    # chest logo (his left breast)
    p.fill(ellipsoid(P, (0.1, 0.5, 0.118), (0.017, 0.012, 0.008)), S['trim'])
    p.fill(dot_at(p, P, (0.1, 0.5, 0.126), 0.004), S['zip'], f=1.15)
    # neck, then the collar: a stand band round the neck and two points lying on the chest
    p.fill(capsule(P, (0, 0.6, 0.004), (0, 0.755, 0.012), 0.047, 0.045), S['skin'], jit=0.03)
    p.paint((p.slot == S['skin']) & (P[1] < 0.69), mul=0.86)
    col = shell(capsule(P, (0, 0.625, -0.006), (0, 0.685, 0.0), 0.067, 0.062), 0.008)
    p.fill(np.maximum(col, P[2] - 0.05), S['trim'])
    for sx in (-1, 1):
        Q = rot_z(rot_x(P, (sx * 0.035, 0.63, 0.09), -0.75), (sx * 0.035, 0.63, 0.09), sx * 0.45)
        p.fill(rbox(Q, (sx * 0.035, 0.63, 0.09), (0.03, 0.006, 0.026), 0.005), S['trim'])
    p.paint((p.slot == S['trim']) & (P[1] > 0.6) & (P[2] < 0.0), f=0.92)
    p.grain(0.03)
    return p


def head(res):
    # drawn 10% larger than sculpted (a slightly heroic, readable head from the game camera)
    p = Sculpt('m_head', 'head', res / HEAD_SCALE, ((-0.15, -0.03, -0.15), (0.15, 0.3, 0.22)), seed=16, scale=HEAD_SCALE)
    P = p.P
    skull = smin(ellipsoid(P, (0, 0.13, -0.01), (0.092, 0.108, 0.102)), ellipsoid(P, (0, 0.075, 0.025), (0.078, 0.072, 0.08)), 0.04)
    skull = smin(skull, ellipsoid(P, (0, 0.034, 0.058), (0.048, 0.034, 0.042)), 0.03)                     # square chin
    skull = smin(skull, union(ellipsoid(P, (0.052, 0.098, 0.052), (0.032, 0.026, 0.03)), ellipsoid(P, (-0.052, 0.098, 0.052), (0.032, 0.026, 0.03))), 0.03)   # cheekbones
    skull = smin(skull, capsule(P, (-0.05, 0.138, 0.085), (0.05, 0.138, 0.085), 0.012), 0.015)                  # brow ridge
    nose = smin(capsule(P, (0, 0.124, 0.094), (0, 0.092, 0.113), 0.0115, 0.0135), ellipsoid(P, (0, 0.088, 0.1), (0.021, 0.011, 0.013)), 0.008)
    ears = union(ellipsoid(P, (0.094, 0.112, -0.008), (0.015, 0.03, 0.023)), ellipsoid(P, (-0.094, 0.112, -0.008), (0.015, 0.03, 0.023)))
    p.fill(union(skull, nose, ears), S['skin'], jit=0.02)
    sk = p.slot == S['skin']
    p.texture(sk, 30, 0.035)
    p.paint(sk & (P[1] < 0.072) & (P[2] > 0.0), mul=0.94)                                             # jaw a touch darker (stubble shade)
    p.paint(ellipsoid(P, (0, 0.115, 0.102), (0.012, 0.02, 0.02)), mul=1.07)                           # nose bridge highlight
    p.paint(ellipsoid(P, (0, 0.081, 0.11), (0.016, 0.006, 0.02)), mul=0.7)                            # nostrils
    for sx in (-1, 1):
        p.paint(ellipsoid(P, (sx * 0.1, 0.112, -0.006), (0.008, 0.018, 0.012)), mul=0.75)             # inner ear
        p.paint(ellipsoid(P, (sx * 0.055, 0.088, 0.07), (0.022, 0.015, 0.02)), mul=1.06)              # cheeks catch the light
    # eyes: dark ovals in shallow sockets with a white catch-light, eyelid shadow, bold brows (hair slot, darkened)
    for sx in (-1, 1):
        p.carve(ellipsoid(P, (sx * 0.035, 0.117, 0.1), (0.017, 0.016, 0.013)))
        p.fill(ellipsoid(P, (sx * 0.035, 0.116, 0.082), (0.012, 0.016, 0.011)), S['eye'])
        p.paint((ellipsoid(P, (sx * 0.035, 0.133, 0.088), (0.02, 0.006, 0.02)) < 0) & (p.slot == S['skin']), mul=0.78)
        p.paint((dot_at(p, P, (sx * 0.031, 0.122, 0.092), 0.004) < 0) & (p.slot == S['eye']), slot=S['metal'], f=1.45)
        p.fill(capsule(P, (sx * 0.015, 0.142, 0.095), (sx * 0.057, 0.149, 0.084), 0.008, 0.0065), S['hair'], f=0.7)
    # mouth: a confident half-smile, slightly higher on his left
    pts = [(x, 0.052 + 20 * x * x + 0.08 * x, 0.099 - 0.25 * abs(x)) for x in np.linspace(-0.028, 0.028, 7)]
    for a, b in zip(pts[:-1], pts[1:]):
        p.carve(capsule(P, a, b, 0.0045))
    m = union(*[capsule(P, a, b, 0.0085) for a, b in zip(pts[:-1], pts[1:])])
    p.paint(m, slot=S['mouth'])
    p.paint((ellipsoid(P, (0, 0.042, 0.096), (0.016, 0.006, 0.01)) < 0) & (p.slot == S['skin']), mul=1.08)  # lower lip highlight
    # short hair: back, sides and sideburns under the cap, with strands
    shellh = ellipsoid(P, (0, 0.13, -0.012), (0.099, 0.116, 0.108))
    region = ((P[2] < 0.02) | (np.abs(P[0]) > 0.08)) & (P[1] > 0.065) & (P[1] < 0.21)
    region &= ~((np.abs(P[0]) > 0.075) & (P[1] < 0.145) & (P[2] < 0.025) & (P[2] > -0.04))             # round the ears
    region &= ~((P[2] > -0.02) & (P[1] < 0.105))                                                       # sideburns stop at the ear lobe
    hair = np.where((shellh < 0) & region, -1.0, 1.0)
    p.fill(hair, S['hair'], jit=0.04)
    hm = p.slot == S['hair']
    p.paint(hm, mul=1 + 0.12 * np.sin(np.arctan2(P[0], P[2]) * 46 + 6 * vnoise(P, 30, 5)))
    p.paint(hm & (P[1] < 0.09), mul=0.85)                                                             # faded nape
    # cap: six-panel crown, seams, eyelets, button, sweatband, strap opening at the back, a curved brim
    cr = ellipsoid(P, (0, 0.17, -0.01), (0.101, 0.099, 0.113))
    p.fill(np.where((cr < 0) & (P[1] > 0.158), -1.0, 1.0), S['cap'], jit=0.01)
    cp = (p.slot == S['cap'])
    ang = np.arctan2(P[0], P[2] + 0.01)
    p.paint(cp & (np.abs(np.sin(3 * ang)) < 0.06) & (P[1] > 0.182), mul=0.9)
    p.paint(cp & (P[1] < 0.168), mul=0.9)
    for k in range(6):
        a = (k + 0.5) * math.pi / 3
        p.paint((dot_at(p, P, (math.sin(a) * 0.075, 0.235, math.cos(a) * 0.085 - 0.01), 0.003) < 0) & cp, f=0.6)
    p.fill(sphere(P, (0, 0.27, -0.01), 0.012), S['cap'], f=0.9)
    p.carve(np.where((P[2] < -0.07) & (np.abs(P[0]) < 0.032 - 0.4 * np.maximum(P[1] - 0.182, 0)) & (P[1] < 0.2) & (P[1] > 0.152), -1.0, 1.0))
    p.fill(np.where((P[2] < -0.06) & (np.abs(P[0]) < 0.04) & (np.abs(P[1] - 0.165) < 0.006) & (cr < 0.004) & (cr > -0.01), -1.0, 1.0), S['strap'])
    p.fill(ellipsoid(P, (0, 0.212, 0.098), (0.02, 0.013, 0.009)), S['polo'])                          # logo
    p.fill(dot_at(p, P, (0, 0.212, 0.106), 0.003), S['trim'])
    yb = 0.163 - 2.0 * P[0] ** 2 - 0.16 * np.maximum(P[2] - 0.08, 0)
    rim = (P[0] / 0.09) ** 2 + ((P[2] - 0.085) / 0.088) ** 2
    brim = (rim < 1) & (P[2] > 0.07) & (np.abs(P[1] - yb) < 0.0075)
    p.fill(np.where(brim, -1.0, 1.0), S['cap'], f=0.96)
    p.paint(brim & (P[1] < yb), f=0.66)                                                               # dark undervisor
    p.paint(brim & (rim > 0.78), mul=0.9)                                                             # brim stitching
    p.grain(0.02)
    return p


HEAD_SCALE = 1.1



def arm_upper(side, res):
    sgn = 1 if side == 'L' else -1
    p = Sculpt(f'm_arm{side}', f'arm{side}', res, ((-0.11, -0.35, -0.11), (0.11, 0.1, 0.11)), seed=17 if side == 'L' else 18)
    P = p.P
    a = smin(capsule(P, (0, 0, 0), (0, -UPPER, 0), 0.054, 0.043), sphere(P, (0, 0.0, 0), 0.062), 0.03)
    a = smin(a, ellipsoid(P, (0, -0.17, 0.014), (0.045, 0.075, 0.046)), 0.03)                         # biceps
    p.fill(smin(a, sphere(P, (0, -UPPER, -0.004), 0.044), 0.02), S['skin'], jit=0.03)
    p.paint(ellipsoid(P, (0, -0.19, 0.035), (0.028, 0.05, 0.02)), mul=1.06)
    p.paint(ellipsoid(P, (0, -0.27, -0.04), (0.03, 0.03, 0.02)), mul=0.88)                            # elbow crease
    sl = smin(capsule(P, (0, 0.0, 0), (0, -0.16, 0.0), 0.063, 0.061), sphere(P, (sgn * 0.004, 0.0, 0), 0.064), 0.03)
    p.fill(sl, S['polo'], jit=0.025)
    p.fill(capsule(P, (0, -0.148, 0), (0, -0.17, 0), 0.066), S['trim'])                               # cuff
    p.paint((p.slot == S['trim']) & (np.abs(P[1] + 0.159) < 0.004), f=0.85)
    folds(p, p.slot == S['polo'], P, (0.2, 1.0, 0.3), 90, 0.07, seed=7)
    p.paint((p.slot == S['polo']) & (P[1] < -0.12), mul=0.93)
    p.texture(p.slot == S['skin'], 26, 0.05)
    p.grain(0.03)
    return p


def arm_fore(side, res):
    """Forearm and fist. The fist is sculpted round a grip that runs along W (the direction the IK keeps the shaft in, in this
    part's space), knuckles out (+z), four finger rolls, a thumb along the shaft. The lead hand wears the glove."""
    glove = side == 'L'
    sgn = 1 if glove else -1
    p = Sculpt(f'm_fore{side}', f'forearm{side}', res, ((-0.11, -0.5, -0.1), (0.11, 0.07, 0.12)), seed=27 if glove else 28)
    P = p.P
    a = smin(sphere(P, (0, 0, -0.004), 0.045), capsule(P, (0, 0, 0), (0, -0.345, 0.004), 0.044, 0.031), 0.02)
    a = smin(a, ellipsoid(P, (0, -0.095, 0.008), (0.05, 0.095, 0.045)), 0.03)
    p.fill(a, S['skin'], jit=0.03)
    p.paint(ellipsoid(P, (0, -0.1, 0.03), (0.03, 0.08, 0.02)), mul=1.05)
    c = np.array((0.0, -FORE, HZ))
    al = math.radians(GRIP_ANGLE)
    w = np.array((sgn * math.cos(al), -math.sin(al), 0.0))
    z = np.array((0.0, 0.0, 1.0))
    t = np.cross(w, z)
    Q = frame(P, c, w, t, z)                       # (along the shaft, across, back of the hand)
    palm = rbox(Q, (0.0, 0.0, 0.004), (0.043, 0.03, 0.028), 0.018)
    fingers = union(*[np.sqrt((np.sqrt(Q[1] ** 2 + (Q[2] + 0.002) ** 2) - 0.02) ** 2 + (Q[0] - a0) ** 2) - 0.0105 for a0 in (-0.03, -0.01, 0.01, 0.03)])
    fist = smin(palm, fingers, 0.006)
    wrist = capsule(P, (0, -0.33, 0.004), c + np.array((0, 0.02, 0.0)), 0.031, 0.034)
    thumb = capsule(Q, (-0.012, -0.022, 0.012), (0.034, -0.026, 0.0), 0.0095, 0.0085)
    p.fill(smin(smin(fist, wrist, 0.02), thumb, 0.006), S['glove'] if glove else S['skin'], jit=0.02)
    hand = ((p.slot == S['glove']) if glove else (P[1] < -0.36)) & (np.abs(Q[0]) < 0.05) & (np.abs(Q[1]) < 0.045)
    for a0 in (-0.02, 0.0, 0.02):                                                                     # gaps between the fingers
        p.paint(hand & (np.abs(Q[0] - a0) < 0.0035) & (Q[2] < 0.0), mul=0.72)
    p.paint(hand & (Q[2] > 0.024), mul=1.06)                                                          # knuckles catch the light
    p.paint(hand & (np.abs(Q[1] + 0.022) < 0.012) & (np.abs(Q[2] - 0.006) < 0.008), mul=0.88)        # thumb crease
    if glove:
        p.paint((P[1] < -0.33) & (P[1] > -0.35), slot=S['glove'], f=0.92)                            # cuff of the glove
        p.fill(rbox(P, (0, -0.352, 0.034), (0.02, 0.011, 0.005), 0.003), S['strap'])                  # velcro tab on the back
        p.paint((p.slot == S['glove']) & (np.mod(np.floor((P[0] + 1) / 0.0125) + np.floor((P[1] + 1) / 0.0125), 2) == 0) & (Q[2] > 0.02), mul=0.95)  # perforations
    p.texture(p.slot == S['skin'], 26, 0.05)
    p.grain(0.03)
    return p


GRIP_ANGLE = 38.0     # degrees the sculpted grip line dips below the fist's across-axis (between address ~58 and the cocked top ~0)


# ------------------------------------------------------------------------------------------------ the bag
def golf_bag(res):
    """A stand bag carried on his back: tapered body, top cuff with dividers, head-covered woods, irons and a putter, pockets with
    zips, folded stand legs, a towel and a padded strap over the right shoulder. On the `bag` joint, which sits at the torso
    origin, so the geometry is in torso space: the game also stands a copy of it on the ground (7.8 cm up) beside him."""
    p = Sculpt('m_bag', 'bag', res, ((-0.2, -0.1, -0.46), (0.22, 1.12, 0.17)), seed=19)
    P = p.P
    B, T = np.array([0.0, 0.03, -0.215]), np.array([0.0, 0.78, -0.28])
    ax = (T - B) / np.linalg.norm(T - B)
    up = ax
    side = np.array([1.0, 0.0, 0.0])
    out = np.cross(side, up)                      # points away from his back
    Qb = frame(P, B, side, up, out)
    body = np.sqrt((Qb[0] / 1.08) ** 2 + Qb[2] ** 2) - (0.098 + 0.02 * np.clip(Qb[1] / 0.76, 0, 1))
    body = np.maximum(body, np.maximum(-Qb[1] - 0.06, Qb[1] - 0.76))
    p.fill(body, S['bag'], jit=0.02)
    p.fill(np.maximum(np.sqrt((Qb[0] / 1.08) ** 2 + Qb[2] ** 2) - 0.105, np.abs(Qb[1] + 0.02) - 0.045), S['bag_trim'], f=0.62)     # base
    for y0 in (0.36, 0.6):
        p.paint((np.abs(Qb[1] - y0) < 0.012) & (p.slot == S['bag']), slot=S['bag_trim'], f=0.9)
    p.paint((p.slot == S['bag']) & (Qb[2] < -0.05), mul=0.9)
    folds(p, p.slot == S['bag'], P, (0.0, 1.0, 0.0), 40, 0.05)
    # top cuff + dividers
    cuff = np.maximum(np.sqrt((Qb[0] / 1.08) ** 2 + Qb[2] ** 2) - 0.13, np.abs(Qb[1] - 0.75) - 0.05)
    p.fill(cuff, S['bag_trim'])
    p.paint((np.abs(Qb[1] - 0.715) < 0.006) & (p.slot == S['bag_trim']), f=0.8)
    p.carve(np.maximum(np.sqrt((Qb[0] / 1.08) ** 2 + Qb[2] ** 2) - 0.105, np.abs(Qb[1] - 0.8) - 0.03))
    p.fill(np.maximum(np.sqrt((Qb[0] / 1.08) ** 2 + Qb[2] ** 2) - 0.11, np.abs(Qb[1] - 0.755) - 0.012), S['dark'])
    # big pocket on the outer face, with a zip and pull; ball pocket on his left side; small pocket on the right
    pk = ellipsoid(Qb, (0, 0.27, 0.11), (0.08, 0.16, 0.045))
    p.fill(pk, S['bag_trim'], f=0.85)
    p.paint(ellipsoid(Qb, (0, 0.27, 0.11), (0.064, 0.14, 0.05)), slot=S['bag'], f=1.08)
    p.paint((np.abs(Qb[1] - 0.405) < 0.006) & (np.abs(Qb[0]) < 0.06), slot=S['metal'], f=0.8)
    p.fill(rbox(Qb, (0.05, 0.39, 0.15), (0.006, 0.014, 0.004), 0.002), S['metal'])
    p.fill(ellipsoid(Qb, (0.1, 0.22, 0.0), (0.04, 0.1, 0.07)), S['bag_trim'], f=0.85)
    # stand legs folded flat along the outer face (rails painted into the shell), with a rubber foot and a hinge cap each
    for sx in (-1, 1):
        p.paint((np.abs(Qb[0] - sx * 0.068) < 0.009) & (Qb[2] > 0.06) & (Qb[1] > -0.02) & (Qb[1] < 0.62), slot=S['metal'], f=0.95)
        p.fill(sphere(P, B + side * sx * 0.07 + out * 0.112 - up * 0.03, 0.016), S['dark'])
        p.fill(sphere(P, B + side * sx * 0.068 + out * 0.118 + up * 0.62, 0.017), S['dark'])
    # towel hanging from a ring at the top cuff, his right side
    tq = frame(P, B + up * 0.62 - side * 0.13 + out * 0.02, side, up, out)
    towel = rbox(tq, (0, -0.07, 0), (0.008, 0.09, 0.05), 0.006)
    p.fill(towel, S['zip'], jit=0.03)
    p.paint((np.abs(tq[1] + 0.13) < 0.01) & (p.slot == S['zip']), slot=S['trim'])
    p.paint((p.slot == S['zip']), mul=1 + 0.08 * np.sin(tq[2] * 160))
    p.fill(torus_y(frame(P, B + up * 0.73 - side * 0.125, up, side, out), 0.016, 0.005), S['metal'])
    # the clubs: woods in knitted head covers at the back, irons in a row, the putter with its cover
    clubs = [(-0.05, -0.04, 0.27, 'wood'), (0.0, -0.06, 0.31, 'wood'), (0.05, -0.04, 0.26, 'wood'),
             (-0.065, 0.03, 0.2, 'iron'), (-0.025, 0.045, 0.19, 'iron'), (0.015, 0.045, 0.2, 'iron'), (0.055, 0.03, 0.18, 'iron'), (0.075, -0.01, 0.17, 'putter')]
    for i, (dx, dz, h, kind) in enumerate(clubs):
        base = T + side * dx + out * (-dz)
        top = base + up * h + side * dx * 0.5 - out * dz * 0.4
        if kind == 'wood':
            p.fill(capsule(P, base, top, 0.016), S['cover'], f=0.92)
            p.fill(ellipsoid(P, top + up * 0.04, (0.036, 0.048, 0.04)), S['cover'])
            cov = ellipsoid(P, top + up * 0.04, (0.04, 0.052, 0.044)) < 0
            p.paint(cov & (np.abs(P[1] - top[1] - 0.04) < 0.009), slot=S['bag_trim'])
            p.paint(cov & (P[1] > top[1] + 0.07), mul=0.88)
            p.fill(sphere(P, top + up * 0.092, 0.014), S['bag_trim'])                                # pom-pom
        else:
            p.fill(capsule(P, base, top, max(0.0065, res * 0.74)), S['metal'], f=0.92)
            if kind == 'iron':
                hq = frame(P, top + up * 0.012, side, up, out)
                p.fill(rbox(hq, (0.0, 0.022, 0.012), (0.009, 0.026, 0.034), 0.006), S['metal'], f=1.05 - 0.07 * (i % 2))
                p.paint((np.abs(hq[2] - 0.044) < 0.004) & (p.slot == S['metal']), f=0.75)
            else:
                p.fill(rbox(P, top + up * 0.025, (0.02, 0.02, 0.045), 0.008), S['cover'], f=0.8)
    # padded strap: from the top of the bag over his right shoulder, across the chest, round his left side back to the bag
    pts = [(-0.08, 0.7, -0.21), (-0.15, 0.665, -0.08), (-0.155, 0.66, 0.02), (-0.12, 0.58, 0.115), (-0.04, 0.44, 0.135),
           (0.06, 0.3, 0.125), (0.14, 0.2, 0.085), (0.165, 0.16, -0.02), (0.1, 0.17, -0.15)]
    for a, b in zip(pts[:-1], pts[1:]):
        p.fill(capsule(P, a, b, 0.016), S['bag'], f=0.8)                                              # strap in the bag's colour
    p.fill(ellipsoid(P, (-0.155, 0.655, -0.03), (0.035, 0.022, 0.07)), S['bstrap'], f=1.1)            # shoulder pad
    p.paint((p.slot == S['bag']) & (P[2] > -0.17) & (np.mod(np.floor(P[1] / 0.02) + np.floor(P[2] / 0.02), 2) == 0), mul=0.92)
    p.fill(rbox(P, (0.02, 0.37, 0.135), (0.018, 0.012, 0.009), 0.004), S['buckle'], glow=0.1)
    p.grain(0.03)
    return p


def build_golfer(lod=0):
    res = LOD_RES[lod]
    rig = rig_joints()
    for side in 'LR':
        rig.add(thigh(side, res)); rig.add(shin(side, res)); rig.add(foot(side, res))
    rig.add(torso(res)); rig.add(head(res)); rig.add(golf_bag(res)); rig.add(pelvis(res))
    for side in 'LR':
        rig.add(arm_upper(side, res)); rig.add(arm_fore(side, res))
    rig.author = lambda: animate(rig)
    return rig


# ------------------------------------------------------------------------------------------------ clubs
# Club heads: local y is vertical at address (the game turns the head by the shaft's tilt), +x faces the target (the face), +z runs
# from the hosel out to the toe (away from him). The sole height below the end of the shaft is measured from the sculpt (drop).
def club_head(kind, res):
    C = CLUB_SLOTS
    h = Sculpt(f'm_{kind}_head', f'{kind}_head', res, ((-0.15, -0.11, -0.04), (0.04, 0.03, 0.16)))
    P = h.P
    if kind == 'wood':
        body = ellipsoid(P, (-0.062, -0.041, 0.064), (0.06, 0.033, 0.066))
        body = smin(body, ellipsoid(P, (-0.03, -0.045, 0.062), (0.032, 0.03, 0.06)), 0.02)
        body = np.maximum(np.maximum(body, P[0] + 0.006), -P[1] - 0.074)
        hosel = capsule(P, (0, 0.0, 0), (-0.008, -0.034, 0.014), 0.0075, 0.009)
        h.fill(smin(body, hosel, 0.012), C['head'])
        h.paint(P[1] > -0.036 + 0.15 * np.maximum(P[0] + 0.03, 0), slot=C['crown'])                  # crown
        h.paint((P[0] > -0.014) & (P[1] < -0.012), slot=C['head'], f=0.62)                            # face
        h.paint((P[0] > -0.014) & (np.abs(np.mod(P[1] + 0.074, 0.008)) < 0.0013) & (P[1] < -0.02) & (P[1] > -0.068), f=0.45)   # grooves
        h.paint((P[1] < -0.066), f=0.7)                                                              # sole
        h.paint((np.abs(P[1] + 0.033) < 0.0035) & (P[0] < -0.012), f=0.8)                            # crown/skirt line
        h.fill(dot_at(h, P, (-0.012, -0.012, 0.064), 0.004), C['accent'])                            # alignment mark
        h.fill(sphere(P, (-0.1, -0.07, 0.07), 0.009), C['accent'], glow=0.4)                         # sole weight
    elif kind == 'iron':
        top = -0.042 + 0.17 * np.clip(P[2], 0, 0.08)                                                  # top line rises to the toe
        blade = rbox(P, (-0.016, -0.06, 0.042), (0.012, 0.026, 0.044), 0.009)
        blade = np.maximum(blade, P[1] - top)
        blade = smin(blade, ellipsoid(P, (-0.022, -0.074, 0.044), (0.016, 0.01, 0.046)), 0.008)        # sole / muscle
        hosel = capsule(P, (0, 0.0, 0), (-0.01, -0.05, 0.006), 0.0072, 0.0085)
        h.fill(smin(blade, hosel, 0.01), C['head'])
        h.carve(rbox(P, (-0.034, -0.056, 0.046), (0.008, 0.014, 0.03), 0.004))                        # cavity back
        h.paint(P[0] > -0.009, slot=C['crown'])                                                       # milled face
        h.paint((P[0] > -0.009) & (np.abs(np.mod(P[1] + 0.084, 0.0065)) < 0.0012) & (P[1] > -0.078) & (P[2] > 0.01) & (P[2] < 0.08), f=0.55)   # grooves
        h.paint(P[1] < -0.08, f=0.68)
        h.fill(rbox(P, (-0.031, -0.06, 0.05), (0.002, 0.008, 0.018), 0.002), C['accent'])            # badge in the cavity
    else:
        blade = rbox(P, (-0.022, -0.035, 0.052), (0.013, 0.0155, 0.056), 0.006)
        neck = smin(capsule(P, (0, 0.0, 0), (0, -0.012, 0.0), 0.0065), capsule(P, (0, -0.012, 0.0), (-0.012, -0.018, 0.012), 0.0065), 0.004)
        h.fill(smin(blade, neck, 0.006), C['head'])
        h.paint(P[0] > -0.01, slot=C['crown'])                                                        # milled face
        h.paint(P[1] > -0.022, slot=C['crown'], f=0.9)
        h.fill(rbox(P, (-0.022, -0.0195, 0.052), (0.0025, 0.0015, 0.022), 0.001), C['accent'])       # sight line
        h.paint(P[1] < -0.046, f=0.65)
        h.carve(rbox(P, (-0.038, -0.03, 0.052), (0.004, 0.008, 0.04), 0.003))                         # cavity
    h.grain(0.02)
    return h


@lru_cache(None)
def head_drop(kind):
    """How far the sole hangs below the end of the shaft, in voxel units (0.065 m), measured on the LOD 0 sculpt."""
    h = club_head(kind, CLUB_RES[0])
    j = np.argwhere(h.occ)[:, 1].min()
    return round(-(h.lo[1] + j * h.res) / VS, 3)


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
        s.fill(capsule(P, (0, -0.24, 0), (0, -Lm, 0), max(rs, 0.0068), rs), C['shaft'])               # tapered steel
        s.paint((np.mod(P[1], 0.045) < 0.004) & (P[1] > -0.6), f=1.25)                                 # steps in the steel
        s.fill(capsule(P, (0, 0.045, 0), (0, -0.24, 0), 0.0118, 0.0092), C['grip'])                   # grip, thick at the butt
        s.fill(capsule(P, (0, 0.044, 0), (0, 0.047, 0), 0.0122), C['grip'], f=0.75)                    # butt cap
        s.paint((P[1] < 0.042) & (np.abs(np.mod(P[1] - 0.045 + 3 * np.arctan2(P[0], P[2]) * 0.003, 0.016)) < 0.0025), f=0.75)   # wrap
        s.fill(capsule(P, (0, -0.235, 0), (0, -0.25, 0), 0.0095, 0.0075), C['accent'])               # collar under the grip
        s.fill(capsule(P, (0, -Lm + 0.035, 0), (0, -Lm + 0.002, 0), max(rs, 0.0072), max(rs, 0.0078)), C['grip'], f=1.2)  # ferrule
        rig.add(s)
        rig.add(club_head(kind, res))
    return rig


# ------------------------------------------------------------------------------------------------ animation: kinematics
def E(rx, ry, rz):
    """three.js 'XYZ' Euler (game space) -> quaternion."""
    return Euler((rx, ry, rz), 'ZYX').to_quaternion()


def _local(name, pose):
    parent, rest_pos, rest_rot = JT[name]
    d = pose.get(name) or {}
    off = d.get('pos', (0, 0, 0))
    q = Quaternion(d['quat']) if 'quat' in d else E(*d.get('rot', rest_rot))
    t = Vector([(rest_pos[i] + off[i]) * VS for i in range(3)])
    return Matrix.Translation(t) @ q.to_matrix().to_4x4()


def world(name, pose):
    m = _local(name, pose)
    p = JT[name][0]
    while p:
        m = _local(p, pose) @ m
        p = JT[p][0]
    return m


def wquat(name, pose):
    return world(name, pose).to_quaternion()


def stabilise_head(pose, q_world):
    """Give the head a world orientation regardless of what the torso does (a steady head over the ball)."""
    pose['head'] = {'quat': wquat('torso', pose).inverted() @ q_world}


def sockets(pose, girdle=0.0):
    """Shoulder sockets (on the chest) in `arms` space. `girdle` tilts the pair: the lead shoulder up, the trail shoulder down (the trail
    hand is lower on the grip)."""
    T = world('torso', pose)
    A = world('arms', pose).inverted()
    c, sn = math.cos(girdle), math.sin(girdle)
    return {s: A @ (T @ Vector((sg * SOCK * c, SHOULDER_LOCAL + sg * SOCK * sn, -0.004))) for s, sg in (('L', 1), ('R', -1))}


def place_socket(pose, side, p):
    rest = JT[f'arm{side}'][1]
    pose[f'arm{side}'] = dict(pose.get(f'arm{side}', {}), pos=tuple(p[i] / VS - rest[i] for i in range(3)))


def arm_ik(side, sock, target, shaft, pole):
    """Two-bone arm from the socket to a fist centred on `target` (all in `arms` space). The forearm's twist puts the shaft along the
    fist's sculpted grip line; the upper arm takes the rest, so the elbow only bends. -> (upper-arm quat, forearm quat)."""
    sgn = 1 if side == 'L' else -1
    tgt = target.copy()
    for _ in range(4):
        d = tgt - sock
        D = min(d.length, UPPER + FORE - 1e-4)
        u = d.normalized()
        ca = clamp((UPPER * UPPER + D * D - FORE * FORE) / (2 * UPPER * D), -1, 1)
        n = pole - u * pole.dot(u)
        n = n.normalized() if n.length > 1e-6 else Vector((sgn, 0, 0))
        dir_up = u * ca + n * math.sqrt(1 - ca * ca)
        elbow = sock + dir_up * UPPER
        yv = (elbow - tgt).normalized()
        sp = shaft - yv * shaft.dot(yv)
        if sp.length < 1e-5:
            sp = Vector((sgn, 0, 0)) - yv * yv.x * sgn
        xv = sp.normalized() * sgn
        zv = xv.cross(yv)
        F = Matrix((xv, yv, zv)).transposed()
        hand = elbow + F @ Vector((0, -FORE, HZ))
        tgt = tgt + (target - hand)
    qF = F.to_quaternion()
    dir_fo = -yv
    qU = dir_fo.rotation_difference(dir_up) @ qF
    return qU, qU.inverted() @ qF


def hold_club(pose, plane, psi, hinge, hub, kind, poles=((0.45, -1.0, -0.35), (-0.45, -1.0, -0.35)), hands='LR', grip_at=None, lead=0.0, girdle=0.0):
    """Arms on the club. `plane` (world quaternion) is the swing plane frame, the arms turn `psi` in it, the club hinges `hinge` at the
    wrists, the fists are `hub` metres from the middle of the shoulders (lead > 0 moves that toward the distance that leaves the lead
    arm all but straight). Solves the elbows (poles given in world space)."""
    k = KINDS[kind]
    pose['shoulders'] = {'quat': wquat('torso', pose).inverted() @ plane}
    pose['arms'] = {'rot': (0, 0, psi)}
    rest = JT['club'][1]
    d = Vector((math.sin(hinge), -math.cos(hinge), 0))
    gm = (GL + GR) / 2
    socks = sockets(pose, girdle)

    def fists(hub):
        cp = Vector((0, -hub, 0.0195)) - d * gm
        return cp, ({s: cp + d * grip_at for s in 'LR'} if grip_at else {'L': cp + d * GL, 'R': cp + d * GR})
    if lead > 0:
        lo, hi = 0.25, 0.8
        for _ in range(24):
            m = (lo + hi) / 2
            if (fists(m)[1]['L'] - socks['L']).length < 0.985 * (UPPER + FORE):
                lo = m
            else:
                hi = m
        hub = lerp(hub, lo, lead)
    for _ in range(40):
        cp, tg = fists(hub)
        if all((tg[s] - socks[s]).length < UPPER + FORE - 0.004 for s in hands):
            break
        hub -= 0.008
    pose['club'] = {'rot': (0, 0, hinge), 'pos': tuple(cp[i] / VS - rest[i] for i in range(3))}
    A = wquat('arms', pose).inverted()
    for i, s in enumerate('LR'):
        place_socket(pose, s, socks[s])
        if s not in hands:
            continue
        qu, qf = arm_ik(s, socks[s], tg[s], d, (A @ Vector(poles[i])).normalized())
        pose[f'arm{s}'] = {'quat': qu, 'pos': pose[f'arm{s}']['pos']}
        pose[f'forearm{s}'] = {'quat': qf}
    return hub


def solve_leg(fz, dy, foot_pitch):
    """Two-bone leg: ankle fz forward and dy below the hip. -> (thigh pitch, knee pitch, ankle pitch) about x (game space)."""
    D = max(0.12, min(math.hypot(fz, dy), THIGH + SHIN - 1e-4))
    delta = math.atan2(fz, dy)
    alpha = math.acos(max(-1, min(1, (THIGH ** 2 + D * D - SHIN ** 2) / (2 * THIGH * D))))
    beta = math.acos(max(-1, min(1, (SHIN ** 2 + D * D - THIGH ** 2) / (2 * SHIN * D))))
    a, b = delta + alpha, delta - beta
    return -a, a - b, b + foot_pitch


def legs(pose, hips_y, stance, splay, lunge=0.0, feet=None):
    """Feet planted like the game's own foot IK (same stance/splay/lunge rule), or `feet` = [(fz, lift, pitch, splay)] per side."""
    for i, side in enumerate('LR'):
        sgn = 1 if i == 0 else -1
        if feet:
            fz, lift, pitch, spl = feet[i]
        else:
            fz, lift, pitch, spl = stance - lunge * (0.25 if i == 0 else 1.0), 0.0, 0.0, splay
        a, k, an = solve_leg(fz, hips_y - FOOT_H - lift, pitch)
        pose[f'thigh{side}'] = {'rot': (a, 0, sgn * spl)}
        pose[f'shin{side}'] = {'rot': (k, 0, 0)}
        pose[f'foot{side}'] = {'rot': (an, 0, 0)}


def finish(pose):
    """Key every joint in every clip (joints a clip leaves out would keep whatever pose the previous clip left them in)."""
    for name, (parent, pos, rot) in JT.items():
        if parent and name not in pose:
            pose[name] = {'rot': rot}
    return pose


# ------------------------------------------------------------------------------------------------ the swing
# After golfproguides.com "The anatomy of a golf swing": a shoulder-width stance (wider with the driver) with the toes turned out and
# the ball forward for the longer clubs; a smooth one-piece takeaway into a full shoulder turn, the weight on the inside of the back
# foot and the lead arm long; a downswing the hips start, the wrists holding their angle; an impact with the weight on the lead
# foot, the hips open, a little right-side bend and the hands ahead of the club head; arms out to the target, then a balanced finish
# on the lead leg, facing the target, up on the back toe.
_GEOM, _IMPACT = {}, {}
TOE = Vector((0.0, -FOOT_H, 0.16))      # the ball of the foot, in foot space: what a lifted heel pivots on
HEAD_UP = 11 * VS                       # hips to the neck: how far a side bend moves the head
PARAMS = ('psi', 'hinge', 'sh', 'pel', 'lean', 'roll', 'drop', 'hub', 'lead', 'hy', 'hp', 'ptilt', 'pyaw', 'sway', 'hz', 'heel', 'tyaw', 'slide')


def hands_mid(pose):
    return (world('forearmL', pose) @ Vector((0, -FORE, HZ)) + world('forearmR', pose) @ Vector((0, -FORE, HZ))) / 2


def leg3(pose, side, ankle, q_foot, pole):
    """Two-bone leg in 3-D (the hips must already be posed): the ankle at `ankle`, the shoe turned `q_foot`, the knee toward `pole`
    (all in root space). The thigh's and the shin's x axis is the knee hinge, as in the 2-D solver."""
    q_hips = wquat('hips', pose)
    H = world(f'thigh{side}', {'hips': pose['hips']}).translation
    d = ankle - H
    D = clamp(d.length, 0.12, THIGH + SHIN - 1e-4)
    u = d.normalized()
    ca = clamp((THIGH * THIGH + D * D - SHIN * SHIN) / (2 * THIGH * D), -1, 1)
    n = pole - u * pole.dot(u)
    n = n.normalized() if n.length > 1e-6 else Vector((0, 0, 1))
    kdir = u * ca + n * math.sqrt(1 - ca * ca)
    K, A = H + kdir * THIGH, H + u * D
    yt = -kdir
    xt = yt.cross(n).normalized()
    qT = Matrix((xt, yt, xt.cross(yt))).transposed().to_quaternion()
    ys = (K - A).normalized()
    qS = Matrix((xt, ys, xt.cross(ys))).transposed().to_quaternion()
    pose[f'thigh{side}'] = {'quat': q_hips.inverted() @ qT}
    pose[f'shin{side}'] = {'quat': qT.inverted() @ qS}
    pose[f'foot{side}'] = {'quat': qS.inverted() @ q_foot}


def address_params(kind, geo):
    k = KINDS[kind]
    return dict(psi=0.0, hinge=0.0, sh=0.0, pel=0.0, lean=k['posture'], roll=k['roll'], drop=k['drop'], hub=k['hub'], lead=0.0, hy=0.0,
                hp=1.0 if kind == 'putter' else 0.85, ptilt=geo['tilt'], pyaw=0.0, sway=0.0, hz=0.0, heel=0.0, tyaw=0.0, slide=0.0)


def pose_from(kind, P, geo):
    """The pose for one set of swing parameters:
    psi / hinge   the arms' turn in the swing plane and the wrists' set (on top of the address values)
    sh / pel      shoulder and hip turn about the spine (+ toward the target)
    lean / roll   the spine: bent forward from the hips, and tilted away from the target (right-side bend)
    drop/sway/hz  the hips: lowered (knee flex), moved toward the target (weight shift), moved toward the ball
    hub / lead    how far the fists are from the shoulders; lead 1 = whatever keeps the lead arm long
    heel/tyaw/slide  the back foot: heel lifted (it pivots on the toe), turned toward the target, toe dragged toward the target
    hy / hp       the head (world yaw and pitch);  ptilt / pyaw  the swing plane"""
    k = KINDS[kind]
    putt = kind == 'putter'
    pose = {}
    q_hips = E(0, P['pel'], 0)
    pose['hips'] = {'rot': (0, P['pel'], 0), 'pos': (P['sway'] / VS, -P['drop'] / VS, P['hz'] / VS)}
    # the spine keeps its angle while the body turns about it, so the head stays where it is
    pose['pelvis'] = {'quat': q_hips.inverted() @ (E(0, 0, P['roll'] * 0.5) @ E(P['lean'] * 0.85, 0, 0) @ q_hips)}
    pose['torso'] = {'quat': q_hips.inverted() @ (E(0, 0, P['roll']) @ E(P['lean'], 0, 0) @ E(0, P['sh'], 0))}
    stabilise_head(pose, E(0, P['hy'], 0) @ E(P['hp'], 0, 0) @ E(0, 0, 0 if putt else -0.05))
    for side, sgn, flare in (('L', 1, k['flare'][0]), ('R', -1, k['flare'][1])):
        yaw = sgn * flare
        ankle = Vector((sgn * k['stance'], FOOT_H, k['fz']))
        q = E(0, yaw, 0)
        if side == 'R':
            toe = ankle + q @ TOE
            yaw += P['tyaw']
            q = E(0, yaw, 0) @ E(P['heel'], 0, 0)
            ankle = toe - q @ TOE + Vector((P['slide'], 0, 0))
        leg3(pose, side, ankle, q, E(0, 0.6 * yaw + 0.4 * P['pel'], 0) @ Vector((0, 0, 1)))
    plane = E(0, P['pyaw'], 0) @ E(-P['ptilt'], 0, 0)
    hold_club(pose, plane, P['psi'] + geo['psi0'], P['hinge'] + geo['hinge0'], P['hub'], kind, lead=P['lead'],
              girdle=geo['girdle'] * clamp(1 - abs(P['psi']) / 0.8))          # the shoulders level out as the arms swing away
    pose['clubhead'] = {'rot': (geo['tilt'], 0, 0), 'pos': (0, -(k['L'] - 15), 0)}
    pose['bag'] = {'rot': (0, 0, 0)}
    return finish(pose)


def club_geometry(kind):
    """Solve the address: the shaft's lean (tilt) so the sole of the club rests on the ground, and the arms' turn / wrist set at
    address (psi0, hinge0) so the hands are where they belong (k['hands']) and the club head is at the ball (k['ball'] toward the target
    from the middle of the stance), and the tilt of the shoulders that leaves the lead arm a touch straighter than the trail arm. Then
    measure where the ball is."""
    if kind in _GEOM:
        return _GEOM[kind]
    k = KINDS[kind]
    drop = head_drop(kind)
    geo = dict(tilt=0.8, psi0=0.0, hinge0=0.0, girdle=0.0)
    lo, hi = 0.25, 1.35
    for _ in range(36):
        geo['tilt'] = (lo + hi) / 2
        for _ in range(5):
            pose = swing_pose(kind, 0.0, 0.0, geo=geo)
            geo['psi0'] += (k['hands'] - hands_mid(pose).x) / k['hub']
            pose = swing_pose(kind, 0.0, 0.0, geo=geo)
            bl, br = (2 * math.acos(min(1, abs(Quaternion(pose[f'forearm{s}']['quat']).w))) for s in 'LR')
            geo['girdle'] = clamp(geo['girdle'] + 0.2 * (bl - br + 0.08), -0.1, 0.25)       # lead arm a touch straighter than the trail arm
            pose = swing_pose(kind, 0.0, 0.0, geo=geo)
            cx = world('clubhead', pose).translation.x
            geo['hinge0'] -= (cx - k['ball']) / (k['L'] * VS)
        y = world('clubhead', pose).translation.y
        if y > drop * VS:
            hi = geo['tilt']                    # head too high: a more upright shaft reaches lower
        else:
            lo = geo['tilt']
    pose = swing_pose(kind, 0.0, 0.0, geo=geo)
    ch = world('clubhead', pose).translation
    _GEOM[kind] = dict(geo, standDist=ch.z + 0.05, ballX=ch.x, L=k['L'], drop=drop, posture=k['posture'], stance=k['stance'], head=tuple(ch),
                       headY=ch.y - drop * VS, handsX=hands_mid(pose).x - ch.x)
    return _GEOM[kind]


def impact_params(kind):
    """Solve the impact: the body where the article puts it (weight on the lead foot, hips open, right-side bend, back heel coming up) and
    the arms (psi, hinge, hub, plane tilt) such that the club head is back at the ball with the hands `ahead` of it."""
    if kind in _IMPACT:
        return _IMPACT[kind]
    geo, k = club_geometry(kind), KINDS[kind]
    A = address_params(kind, geo)
    lean = A['lean'] - 0.03
    I = dict(A, sh=0.3, pel=0.72, lean=lean, roll=A['roll'] + k['shift'] / (HEAD_UP * math.cos(lean)) + 0.02, drop=A['drop'] - 0.012, sway=k['shift'],
             hz=0.02, heel=0.5, tyaw=0.3, hy=-0.06)
    keys = ('psi', 'hinge', 'hub', 'ptilt')
    x = np.array([0.1, -0.15, A['hub'], geo['tilt']])
    want = np.array(geo['head'] + (geo['handsX'] + k['ahead'],))

    def res(x):
        pose = pose_from(kind, dict(I, **dict(zip(keys, (float(v) for v in x)))), geo)
        ch = world('clubhead', pose).translation
        return np.array([ch.x, ch.y, ch.z, hands_mid(pose).x - ch.x]) - want
    for _ in range(20):
        r = res(x)
        if np.abs(r).max() < 1e-5:
            break
        Jm = np.stack([(res(x + 1e-4 * np.eye(4)[i]) - r) / 1e-4 for i in range(4)], 1)
        x = x + np.clip(np.linalg.solve(Jm, -r), -0.2, 0.2)
    I.update(zip(keys, (float(v) for v in x)))
    I['miss'] = float(np.abs(res(x)).max())
    _IMPACT[kind] = I
    return I


def swing_params(kind, b, th, d, geo):
    k = KINDS[kind]
    A = address_params(kind, geo)
    s = sstep
    if kind == 'putter':
        # a shoulder rock: arms and putter swing as one pendulum, the head never moves until the ball is on its way
        if th <= 0 and d > 0:
            b = 1 - d
        return dict(A, psi=-0.5 * math.sin(b * math.pi / 2) + 0.55 * math.sin(clamp(th / 0.8) * math.pi / 2) - 0.03 * s(0.8, 1.0, th),
                    sh=-0.06 * b + 0.07 * th, hy=0.25 * s(0.55, 1.0, th), hp=1.0 - 0.3 * s(0.55, 1.0, th))
    keep = lambda sway, lean: A['roll'] + sway / (HEAD_UP * math.cos(lean))       # the side bend that keeps the head over the ball

    def back(b):
        # a slow one-piece takeaway (arms and shoulders together, the hips following), the wrists set on the way up, the weight
        # moves to the inside of the back foot, the lead arm stays long, a full shoulder turn against a quieter hip turn
        t = 0.25 * b + 0.75 * s(0, 1, b)
        sway, lean = -0.035 * s(0.0, 0.7, b), A['lean'] - 0.04 * b
        psi, hinge, sh, pel = k['top']
        return dict(A, psi=psi * t, hinge=hinge * s(0.2, 0.85, b), sh=sh * t, pel=pel * s(0.15, 1.0, b), lean=lean, roll=keep(sway, lean),
                    drop=A['drop'] + 0.01 * b, lead=s(0.1, 0.6, b), hy=-0.12 * b, ptilt=A['ptilt'] + 0.08 * b, sway=sway)
    if th <= 0 and d <= 0:
        return back(b)
    I = impact_params(kind)
    if th <= 0:
        # the downswing starts from the ground: the weight goes to the lead foot and the hips turn first, the shoulders and arms
        # follow and the wrists hold their angle until late; the back heel comes up as the legs push
        T = back(1.0)
        late = clamp((d - 0.3) / 0.7) ** 1.5
        cur = dict(sway=s(0.0, 0.65, d), pel=0.55 * (1 - (1 - d) ** 2) + 0.45 * d, sh=0.45 * d + 0.55 * d * d, psi=0.25 * d + 0.75 * d * d,
                   hinge=clamp((d - 0.35) / 0.65) ** 1.6, heel=late, tyaw=late, lead=s(0.45, 1.0, d), hub=s(0.45, 1.0, d))
        P = {key: lerp(T[key], I[key], cur.get(key, d)) for key in PARAMS}
        P['roll'] = keep(P['sway'], P['lean']) + 0.02 * d
        P['hinge'] -= 0.12 * math.sin(math.pi * clamp(d / 0.6))                   # the lag: the angle deepens as the hips pull
        P['drop'] += 0.02 * math.sin(math.pi * clamp(d / 0.8))                    # sitting into the lead side before pushing up
        return P
    # through the ball: the arms reach out to the target, the body keeps turning until it faces the target, the weight ends on the
    # lead leg with the back foot up on its toe, the side bend goes and the club wraps over the lead shoulder
    f2 = s(0.62, 0.86, th) - s(0.86, 1.0, th)                                     # the overshoot of the wrap, settling into the held finish
    up = math.sin(clamp(th / 0.6) * math.pi / 2)
    P = {key: I[key] for key in PARAMS}
    P['psi'] = lerp(I['psi'], 2.45, math.sin(clamp(th / 0.78) * math.pi / 2)) + 0.08 * f2 - 0.12 * s(0.78, 1.0, th)
    P['hinge'] = lerp(I['hinge'], 2.1, s(0.18, 0.72, th)) + 0.15 * f2 - 0.2 * s(0.8, 1.0, th)
    P['sh'] = lerp(I['sh'], 1.62, up) + 0.12 * f2 - 0.06 * s(0.85, 1.0, th)
    P['pel'] = lerp(I['pel'], 1.4, math.sin(clamp(th / 0.5) * math.pi / 2)) + 0.06 * f2
    P['lean'] = lerp(I['lean'], 0.08, s(0.1, 0.8, th))
    P['roll'] = lerp(I['roll'], -0.03, s(0.05, 0.7, th))
    P['drop'] = lerp(I['drop'], 0.03, s(0.1, 0.9, th))
    P['hub'] = lerp(lerp(I['hub'], 0.7, s(0.0, 0.25, th)), 0.49, s(0.3, 0.85, th)) + 0.03 * s(0.85, 1.0, th)
    P['hy'] = lerp(I['hy'], 1.25, s(0.15, 0.7, th)) - 0.05 * f2
    P['hp'] = lerp(I['hp'], 0.1, s(0.15, 0.7, th))
    P['ptilt'] = I['ptilt'] * (1 - 0.3 * s(0.2, 0.9, th))
    P['pyaw'] = 0.25 * s(0.3, 1.0, th)
    P['sway'] = lerp(I['sway'], 0.7 * k['stance'], s(0.0, 0.6, th))
    P['hz'] = lerp(I['hz'], 0.04, s(0.0, 0.6, th))
    P['heel'] = lerp(I['heel'], 1.2, up)
    P['tyaw'] = lerp(I['tyaw'], 1.3, up)
    P['slide'] = 0.04 * s(0.1, 0.7, th)
    return P


def swing_pose(kind, b, th, geo=None, d=0.0):
    """b: backswing 0..1 (address to the top; played backwards when a swing is called off), d: downswing 0..1 (the top to impact),
    th: follow-through 0..1 (impact to the finish). d and th take over from b when they are above zero."""
    geo = geo or club_geometry(kind)
    return pose_from(kind, swing_params(kind, b, th, d, geo), geo)


def down_match(kind):
    """For each backswing frame, the downswing frame with the arms at the same height: where a downswing from less than full power
    picks up the strike clip."""
    geo = club_geometry(kind)
    out = []
    for fr in range(25):
        want = swing_params(kind, fr / 24, 0.0, 0.0, geo)['psi']
        lo, hi = 0.0, 1.0
        for _ in range(30):
            m = (lo + hi) / 2
            if swing_params(kind, 1.0, 0.0, max(m, 1e-9), geo)['psi'] < want:
                lo = m
            else:
                hi = m
        out.append(round(lo * 24, 3))
    return out


# ------------------------------------------------------------------------------------------------ walk, bash, celebrate
def walk_pose(fr):
    """A brisk walk (the game plays it fast): heel strike, roll, toe-off; hips swing with the legs, the chest counter-rotates,
    arms swing against the legs a beat late, head bobs and stays level, the bag bounces and sways a beat behind him."""
    phi = 2 * math.pi * fr / 24
    s, c2 = math.sin(phi), math.cos(2 * phi)
    pose = {}
    knee = 0.058 - 0.026 * c2                 # lowest when both feet are down (stride ends), tallest passing
    hips_y = HIP_Y - knee
    hyaw = -0.13 * s
    pose['hips'] = {'rot': (0, hyaw, 0.025 * math.cos(phi)), 'pos': (0, -knee / VS, 0)}
    feet = []
    for i in range(2):
        p = phi + (0 if i == 0 else math.pi)
        fz = math.sin(p) * 0.3
        sw = max(0.0, math.cos(p))
        lift = sw ** 1.4 * 0.11 + 0.025 * max(0.0, math.sin(2 * p)) * (math.cos(p) > 0)
        pitch = 0.32 * max(0.0, math.sin(p)) * sw - 0.35 * max(0.0, -math.sin(p)) * sw ** 0.5 * (1 if math.cos(p) > -0.2 else 0)
        pitch = -0.28 * max(0.0, -math.sin(p)) * max(0.0, math.cos(p)) ** 0.6 + 0.2 * max(0.0, math.sin(p)) * max(0.0, math.cos(p)) ** 2
        feet.append((fz, lift, pitch, 0.03))
    legs(pose, hips_y, 0, 0, feet=feet)
    lean = 0.13 + 0.025 * c2
    pose['pelvis'] = {'rot': (0.05, 0, 0)}
    pose['torso'] = {'rot': (lean, 0.27 * s, -0.04 * math.cos(phi))}
    stabilise_head(pose, E(0, 0.03 * s, 0) @ E(0.04 - 0.035 * c2, 0, 0))
    pose['shoulders'] = {'rot': (0, 0, 0)}
    pose['arms'] = {'rot': (0, 0, 0)}
    sa = math.sin(phi - 0.4)
    for side, sg in (('L', 1), ('R', -1)):
        place_socket(pose, side, Vector((sg * SOCK, 0.0, -0.004)))
        swing = sg * 0.46 * sa
        pose[f'arm{side}'] = dict(pose[f'arm{side}'], rot=(swing + 0.06, 0, sg * 0.09))
        pose[f'forearm{side}'] = {'rot': (-(0.38 + 0.36 * max(0.0, -sg * sa)), 0, 0)}
    pose['club'] = {'pos': (0, 0, 0)}
    pose['clubhead'] = {'rot': (0.8, 0, 0), 'pos': (0, 0, 0)}
    # the bag hangs from the strap on his shoulder: it lags the bob and swings a little side to side
    piv = Vector((0, 0.62, -0.17))
    q = E(0.05 * math.cos(2 * phi - 1.0), 0, 0.05 * math.sin(phi - 0.9))
    t = piv - q @ piv + Vector((0, 0.012 * math.cos(2 * phi - 1.3), 0))
    pose['bag'] = {'quat': q, 'pos': tuple(t / VS)}
    return finish(pose)


def bash_pose(fr):
    """An overhead chop with the club: wind up and back (anticipation, a beat at the top), a fast strike down and forward with a
    lunge onto the front foot, a jarring impact, then a settle back to guard."""
    t = min(fr / FPS, BASH_TIME)
    ease = lambda x: x * x * (3 - 2 * x)
    # keyed values: (time, psi, hinge, twist, lean, drop, lunge, hub)
    K = [(0.0, -0.55, -0.35, 0.0, 0.3, 0.06, 0.0, 0.62),
         (0.1, 1.1, 0.5, -0.25, 0.1, 0.07, -0.02, 0.55),
         (0.2, 2.5, -1.35, -0.5, -0.12, 0.08, -0.05, 0.5),
         (0.26, 2.65, -1.5, -0.55, -0.16, 0.085, -0.06, 0.49),
         (BASH_IMPACT, -0.85, -0.05, 0.5, 0.66, 0.16, 0.4, 0.66),
         (0.42, -0.95, 0.0, 0.55, 0.7, 0.17, 0.42, 0.65),
         (0.55, -0.8, -0.1, 0.45, 0.6, 0.15, 0.36, 0.64),
         (BASH_TIME, -0.55, -0.35, 0.0, 0.3, 0.06, 0.0, 0.62)]
    for i in range(len(K) - 1):
        if K[i][0] <= t <= K[i + 1][0]:
            a, b = K[i], K[i + 1]
            break
    u = (t - a[0]) / (b[0] - a[0])
    if a[0] == 0.26:
        u = u ** 2.2                            # the strike accelerates into impact
    elif a[0] >= 0.55:
        u = ease(u)
        u = u + 0.12 * math.sin(u * math.pi)    # recover overshoots a touch
    else:
        u = ease(u)
    v = [lerp(x, y, u) for x, y in zip(a[1:], b[1:])]
    psi, hinge, tw, ln, dr, lg, hub = v
    if BASH_IMPACT <= t < 0.5:                  # the jolt of the hit
        k = (t - BASH_IMPACT) / (0.5 - BASH_IMPACT)
        psi += math.sin(k * 26) * 0.06 * (1 - k)
        ln += math.sin(k * 26 + 1) * 0.03 * (1 - k)
    pose = {}
    hips_y = HIP_Y - dr
    pose['hips'] = {'rot': (0, 0, 0), 'pos': (0, (hips_y - HIP_Y) / VS, lg / VS)}
    pose['pelvis'] = {'rot': (ln * 0.7, tw * 0.6, 0)}
    pose['torso'] = {'rot': (ln, tw, 0.05)}
    stabilise_head(pose, E(0.25 + 0.25 * sstep(0.2, BASH_IMPACT, t) * (1 - sstep(0.5, BASH_TIME, t)), 0, 0))
    legs(pose, hips_y, 0.05, 0.16, lunge=lg)
    plane = E(0, math.pi / 2 - 0.3, 0)          # a vertical plane, angled a little across him (a chop from over his right shoulder)
    hold_club(pose, plane, psi, hinge, hub, 'iron', poles=((0.6, -1.0, 0.0), (-0.6, -1.0, 0.0)))
    pose['clubhead'] = {'rot': (club_geometry('iron')['tilt'], 0, 0), 'pos': (0, 0, 0)}
    pose['bag'] = {'rot': (0, 0, 0)}
    return finish(pose)


def celebrate_pose(fr):
    """Club thrust up high in his right hand, waving, left fist pumping, chest out, head back, knees bouncing (12-frame loop)."""
    phi = 2 * math.pi * fr / 12
    s, c = math.sin(phi), math.cos(phi)
    pose = {}
    drop = 0.05 + 0.03 * c
    hips_y = HIP_Y - drop
    pose['hips'] = {'rot': (0, 0.08 * s, 0), 'pos': (0, -drop / VS, 0)}
    legs(pose, hips_y, 0.03, 0.12)
    pose['pelvis'] = {'rot': (0.0, 0, 0)}
    pose['torso'] = {'rot': (-0.16 + 0.05 * c, 0.12 * s, -0.06 * s)}
    stabilise_head(pose, E(0, 0.15 * s, 0) @ E(-0.32 + 0.08 * c, 0, 0) @ E(0, 0, 0.08 * s))
    plane = E(0, 0, 0)                           # his frontal plane
    hold_club(pose, plane, -2.55 + 0.15 * s, 0.25 + 0.35 * math.sin(phi + 0.8), 0.6, 'iron', hands='R', grip_at=0.08,
              poles=((0.4, -0.3, -1.0), (-0.9, -0.6, -0.3)))
    # the fist pump: upper arm out to the side, forearm up, the fist driven down on the beat
    q_arms = wquat('arms', pose)
    q_up = q_arms.inverted() @ E(0.35, 0, 1.35 + 0.35 * c)
    pose['armL'] = {'quat': q_up, 'pos': pose['armL']['pos']}
    pose['forearmL'] = {'rot': (0, 0, 1.95 - 0.35 * c)}
    pose['clubhead'] = {'rot': (club_geometry('iron')['tilt'], 0, 0), 'pos': (0, 0, 0)}
    pose['bag'] = {'rot': (0, 0, 0)}
    return finish(pose)


def animate(rig):
    for kind in KINDS:
        rig.clip(f'swing_{kind}', 24, lambda fr, kind=kind: swing_pose(kind, fr / 24, 0.0))
        rig.clip(f'strike_{kind}', 49, lambda fr, kind=kind: swing_pose(kind, 1.0, 0.0, d=fr / 24) if fr <= 24 else swing_pose(kind, 1.0, (fr - 24) / 25))
    rig.clip('walk', 24, walk_pose)
    rig.clip('bash', 19, bash_pose)
    rig.clip('celebrate', 12, celebrate_pose)


def meta():
    kinds = {k: {kk: club_geometry(k)[kk] for kk in ('tilt', 'standDist', 'ballX', 'stance', 'L', 'drop', 'posture')} for k in KINDS}
    return {
        'name': 'golfer', 'slots': SLOTS, 'clubSlots': CLUB_SLOTS, 'voxel': VS, 'lodRes': LOD_RES,
        'dims': dict(hipY=HIP_Y, thigh=THIGH, shin=SHIN, foot=FOOT_H, shoulder=SHOULDER_LOCAL, arm=ARM_LEN, upper=UPPER, fore=FORE),
        'kinds': kinds,
        'clips': {
            # swing: address to the top (frame 24). strike: the top to impact (frame 24) to the finish; match[i] is the strike frame
            # whose arms are where backswing frame i has them (a downswing from less than full power starts there)
            **{f'swing_{k}': dict(frames=24, top=24, fps=FPS, loop=False) for k in KINDS},
            **{f'strike_{k}': dict(frames=49, impact=24, match=down_match(k), fps=FPS, loop=False) for k in KINDS},
            'walk': dict(frames=24, fps=FPS, loop=True), 'bash': dict(frames=19, fps=FPS, loop=False), 'celebrate': dict(frames=12, fps=FPS, loop=True),
        },
    }


def report():
    """Numbers worth checking after a change, through the swing: fist-to-grip error, elbow bends, where the head, the hands and the
    club head are, and how far each leg is from straight."""
    for kind in KINDS:
        g = club_geometry(kind)
        print(f'{kind}: tilt {g["tilt"]:.3f} standDist {g["standDist"]:.3f} ball x {g["ballX"]:.3f} sole {g["headY"]*100:.1f}cm hands ahead {g["handsX"]*100:.1f}cm girdle {g["girdle"]:.3f}')
        if kind != 'putter':
            im = impact_params(kind)
            print('   impact: ' + ' '.join(f'{key} {im[key]:.3f}' for key in ('psi', 'hinge', 'hub', 'ptilt', 'roll', 'drop', 'miss')))
        for name, b, d, th in (('address', 0, 0, 0), ('back .5', 0.5, 0, 0), ('top', 1, 0, 0), ('down .5', 1, 0.5, 0), ('down .8', 1, 0.8, 0),
                               ('impact', 1, 1, 0), ('thru .25', 1, 0, 0.25), ('thru .6', 1, 0, 0.6), ('finish', 1, 0, 1)):
            pose = swing_pose(kind, b, th, d=d)
            top, tip = world('club', pose).translation, world('clubhead', pose).translation
            ax = (tip - top).normalized()
            gaps, bends, reach = [], [], []
            for s in 'LR':
                h = world(f'forearm{s}', pose) @ Vector((0, -FORE, HZ))
                v = h - top
                al = v.dot(ax)
                gaps.append((v - ax * al).length + (1 if al < -0.02 or al > 0.3 else 0))
                bends.append(2 * math.acos(min(1, abs(Quaternion(pose[f'forearm{s}']['quat']).w))))
                reach.append((world(f'foot{s}', pose).translation - world(f'thigh{s}', pose).translation).length / (THIGH + SHIN))
            hd, hm = world('head', pose).translation, hands_mid(pose)
            print(f'   {name:9s} gap {max(gaps)*100:.1f}cm elbows {bends[0]:.2f}/{bends[1]:.2f} head {hd.x:+.2f} {hd.y:.2f} {hd.z:+.2f} hands {hm.x:+.2f} {hm.y:.2f} {hm.z:+.2f}'
                  f' club head {tip.x:+.2f} {tip.y:.2f} {tip.z:+.2f} shaft {ax.x:+.2f} {ax.y:+.2f} {ax.z:+.2f} legs {reach[0]:.3f}/{reach[1]:.3f}')


if __name__ == '__main__':
    import time
    o = parse_args()
    m = meta()
    report()
    for lod in o['lods']:
        t0 = time.time()
        rig = build_golfer(lod).build(1)
        rig.author()
        rig.export(o['out'], f'golfer.l{lod}', meta=m if lod == o['lods'][0] else None, save_blend=(os.path.join(o['blend'], f'golfer.l{lod}.blend') if o['blend'] else None))
        print(f'golfer LOD {lod}: res {LOD_RES[lod]*100:.2f} cm, {sum(p.voxels for p in rig.parts)} voxels, {time.time()-t0:.1f}s')
        clubs = build_clubs(lod).build(1)
        clubs.export(o['out'], f'clubs.l{lod}', save_blend=(os.path.join(o['blend'], 'clubs.blend') if o['blend'] and lod == o['lods'][0] else None))
    print('done')
