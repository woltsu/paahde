"""The warden: a humanoid hunting robot after Boston Dynamics' electric Atlas (a lean, smooth-shelled biped with a round
ring-lamp head on a thin neck), ~2.4 m tall, its right forearm a heavy cannon. Every joint of its upper body turns
freely: the waist spins all the way round, so it can face (and shoot) any way while its legs walk another.

    blender -b --python tools/blender/warden.py                       # writes public/models/warden.glb
    blender -b --python tools/blender/warden.py -- --preview <dir>    # also renders PNG previews into <dir>
    (through tools/blender/run.sh, which runs one Blender at a time)

One top-level node per part, no parenting, identity transforms; the game assembles it (src/world/warden.ts). All
coordinates are three.js (Y up, +Z forward), metres at game size; meshes are built in three.js coordinates and turned
into Blender's Z-up frame just before export. Numbers the rig needs are in shared/warden.ts (WARDEN) and must match the
constants below. Bones hang down their part's -Y with their front at +Z (the game aims them so: src/world/warden.ts).

  Warden_Pelvis    origin = pelvis centre. Hip joints at (+-HIP_X, HIP_Y, 0), the waist's turntable at WAIST.
  Warden_Torso     origin = waist pivot; turns freely about Y (and tilts a little). Shoulders at (+-SH_X, SH_Y, SH_Z),
                   the neck at NECK. The glowing vents on its back pack are WardenGlow.
  Warden_Head      origin = neck pivot; yaws, then pitches. A round disc facing +Z with a ring lamp (WardenEye).
  Warden_HeadBit0..7  the head in pieces, each in the head's frame where it was (shot out, it comes apart).
  Warden_NeckStump origin = neck pivot: what's left when the head's gone (torn shards, cables, a glow: WardenGlow).
  Warden_ThighL/R  origin = hip joint (a ball: yaw, roll, pitch), down -Y to the knee at (0, -THIGH, 0), front +Z.
  Warden_ShinL/R   origin = knee (axis X; the shin swings back, the knee points forward), down -Y to the ankle at
                   (0, -SHIN, 0).
  Warden_FootL/R   origin = ankle; the sole's underside ANKLE below it, toes +Z.
  Warden_UpperArmL/R origin = shoulder (a ball), down -Y to the elbow at (0, -UPPER, 0).
  Warden_ForearmL  origin = elbow, down -Y: wrist at (0, -FORE, 0), then a three-clawed hand.
  Warden_CannonR   origin = elbow, down -Y: the right forearm is a cannon, its muzzle at MUZZLE. Coils and muzzle are
                   WardenGunGlow (the game flares them as it fires).

L is the +X (left) side, R its mirror image (the cannon is built as it is, on the right). Materials are flat Principled
colours (no textures); WardenEye and WardenGunGlow are re-tinted and pulsed by the game. Output is deterministic.
"""

import argparse
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'machines'))
from kit import MB, PI, T, Rx, Ry, Rz, S, export_glb, lin, make_material, tri_count  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
C = Matrix.Rotation(PI / 2, 4, 'X')  # three.js (Y up) -> Blender (Z up)

# --- the rig (shared/warden.ts WARDEN) ---
HIP_X, HIP_Y = 0.15, -0.06
WAIST = (0.0, 0.13, 0.0)
THIGH, SHIN, ANKLE = 0.56, 0.54, 0.10
SH_X, SH_Y, SH_Z = 0.31, 0.60, -0.02
NECK = (0.0, 0.74, 0.03)
UPPER, FORE = 0.38, 0.36
MUZZLE = (0.0, -0.64, 0.025)

# name -> (sRGB hex, metallic, roughness, emission strength or None)
MATERIALS = {
    'WardenShell': (0xcdc5b4, 0.05, 0.5, None),     # smooth sand-bleached shells
    'WardenGrey': (0x55585a, 0.6, 0.45, None),      # actuators and joints
    'WardenDark': (0x18191b, 0.3, 0.7, None),       # recesses, cables, soles
    'WardenSteel': (0x8c8781, 0.85, 0.3, None),     # rods, the barrel, claws
    'WardenHazard': (0xb85a1c, 0.3, 0.6, None),     # faded hazard orange
    'WardenGlass': (0x07090b, 0.2, 0.08, None),     # the head's dark face
    'WardenEye': (0xffffff, 0.0, 0.4, 8.0),         # the ring lamp (tinted and pulsed by the game)
    'WardenGlow': (0xff3a12, 0.0, 0.5, 3.0),        # back pack vents
    'WardenGunGlow': (0xff3a12, 0.0, 0.4, 4.0),     # the cannon's coils and muzzle
}


def sup(a, w, d, n=0.6):
    """Superellipse point at angle a: a boxy, rounded section w across X, d along Z."""
    s, c = math.sin(a), math.cos(a)
    return w / 2 * math.copysign(abs(s) ** n, s), d / 2 * math.copysign(abs(c) ** n, c)


def yring(y, w, d, cz=0.0, segs=12, n=0.6):
    """Section across Y (torsos and limbs run down it)."""
    return [(x, y, cz + z) for x, z in (sup(2 * PI * k / segs + PI / segs, w, d, n) for k in range(segs))]


def xcyl(mb, x0, x1, y, z, r, mat, segs=12):
    """A joint drum along X."""
    return mb.cyl((x0, y, z), (x1, y, z), r, None, segs, mat)


def finish(mb, name):
    bmesh.ops.transform(mb.bm, matrix=C, verts=mb.bm.verts)
    mb.bm.normal_update()
    mesh = bpy.data.meshes.new(name)
    mb.bm.to_mesh(mesh)
    mb.bm.free()
    for m in mb.mats:
        mesh.materials.append(bpy.data.materials[m])
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def mirrored(obj, name):
    """obj's mirror image across X, faces turned back outwards."""
    mesh = obj.data.copy()
    mesh.name = name
    bm = bmesh.new()
    bm.from_mesh(mesh)
    for v in bm.verts:
        v.co.x = -v.co.x
    bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    o = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(o)
    return o


# ================================================================================================== parts

def build_pelvis():
    mb = MB()
    # a wide rounded block, dark underneath
    rings = [yring(-0.13, 0.24, 0.2), yring(-0.08, 0.36, 0.25), yring(0.02, 0.42, 0.27), yring(0.09, 0.36, 0.24),
             yring(0.11, 0.26, 0.2)]
    mb.loft(rings, 'WardenShell', True, True, capmat='WardenDark',
            matfn=lambda i, k: 'WardenDark' if i == 0 else ('WardenGrey' if i == 3 else 'WardenShell'))
    # the waist's turntable: a bearing ring the torso's drum turns on
    mb.cyl((0, 0.08, 0), (0, 0.125, 0), 0.14, None, 20, 'WardenDark')
    mb.cyl((0, 0.095, 0), (0, 0.11, 0), 0.147, None, 20, 'WardenSteel')
    # hip yaw sockets over each ball, and side actuators
    for s in (-1, 1):
        mb.cyl((s * HIP_X, HIP_Y + 0.08, 0), (s * HIP_X, HIP_Y + 0.02, 0), 0.075, 0.07, 12, 'WardenGrey')
        xcyl(mb, s * 0.19, s * 0.225, -0.01, 0, 0.06, 'WardenGrey')
        mb.box((s * 0.205, 0.035, 0.0), (0.035, 0.022, 0.1), 'WardenHazard')
    # a codpiece plate low on the front
    mb.box((0, -0.06, 0.125), (0.14, 0.1, 0.03), 'WardenShell', rot=(-0.25, 0, 0), taper=(1.3, 1))
    return finish(mb, 'Warden_Pelvis')


def build_torso():
    mb = MB()
    # the waist drum, turning on the pelvis's ring
    mb.cyl((0, -0.02, 0), (0, 0.1, 0), 0.112, None, 20, 'WardenGrey')
    mb.cyl((0, 0.03, 0), (0, 0.05, 0), 0.118, None, 20, 'WardenDark')
    # midriff (grey, banded) widening into a deep chest that narrows to the neck
    rings = [yring(0.08, 0.22, 0.18), yring(0.2, 0.28, 0.22, -0.01), yring(0.3, 0.42, 0.28, -0.01),
             yring(0.44, 0.54, 0.33), yring(0.6, 0.58, 0.33, -0.01), yring(0.7, 0.5, 0.29, -0.02),
             yring(0.77, 0.26, 0.2, -0.01)]
    mb.loft(rings, 'WardenShell', True, True, capmat='WardenGrey',
            matfn=lambda i, k: 'WardenGrey' if i < 2 else 'WardenShell')
    for y in (0.12, 0.18):
        mb.loft([yring(y, 0.27, 0.215, -0.005), yring(y + 0.018, 0.27, 0.215, -0.005)], 'WardenDark')
    # chest plates either side of a centre seam, and a hazard bar under them
    for s in (-1, 1):
        mb.box((s * 0.12, 0.55, 0.178), (0.2, 0.22, 0.03), 'WardenShell', rot=(-0.12, s * 0.22, 0))
    mb.box((0, 0.395, 0.152), (0.26, 0.03, 0.03), 'WardenHazard', rot=(0.2, 0, 0))
    # the back pack (its battery), three glowing vents across it
    mb.box((0, 0.5, -0.185), (0.36, 0.36, 0.13), 'WardenGrey', taper=(0.85, 0.8))
    mb.box((0, 0.5, -0.25), (0.28, 0.28, 0.02), 'WardenDark')
    for y in (0.42, 0.5, 0.58):
        mb.box((0, y, -0.262), (0.2, 0.022, 0.012), 'WardenGlow')
    # shoulder housings the arms' balls turn in
    for s in (-1, 1):
        xcyl(mb, s * 0.2, s * (SH_X - 0.07), SH_Y, SH_Z, 0.1, 'WardenGrey', 14)
        xcyl(mb, s * 0.22, s * 0.235, SH_Y, SH_Z, 0.106, 'WardenHazard', 14)
    # neck collar
    mb.cyl((0, NECK[1] - 0.05, NECK[2]), (0, NECK[1] + 0.01, NECK[2]), 0.075, 0.06, 14, 'WardenGrey')
    # cables from the pack over the shoulders
    for s in (-1, 1):
        mb.sweep([(s * 0.12, 0.66, -0.17), (s * 0.18, 0.73, -0.08), (s * 0.23, 0.7, 0.0)], 0.016, 'WardenDark', 5)
    return finish(mb, 'Warden_Torso')


def build_head():
    mb = MB()
    # a thin neck stalk up into a round disc facing forward
    mb.cyl((0, -0.03, 0), (0, 0.07, 0), 0.042, None, 10, 'WardenDark')
    mb.cyl((0, 0.03, 0), (0, 0.06, 0), 0.05, None, 10, 'WardenSteel')
    cy = HEAD_CY
    mb.cyl((0, cy, -0.06), (0, cy, 0.04), 0.15, None, 24, 'WardenShell', capmat='WardenGrey')
    mb.cyl((0, cy, 0.04), (0, cy, 0.055), 0.15, 0.138, 24, 'WardenGrey', cap1=False)
    # the face: dark glass inside a ring lamp
    mb.cyl((0, cy, 0.04), (0, cy, 0.058), 0.112, None, 24, 'WardenGlass')
    ring = lambda r, z: [(r * math.cos(2 * PI * k / 24), cy + r * math.sin(2 * PI * k / 24), z) for k in range(24)]
    mb.loft([ring(0.138, 0.055), ring(0.112, 0.059)], 'WardenEye')
    # a sensor brow on top, a lidar bump at the back
    mb.box((0, cy + 0.15, -0.01), (0.12, 0.03, 0.07), 'WardenGrey', taper=(0.8, 0.8))
    mb.cyl((0, cy + 0.02, -0.06), (0, cy + 0.02, -0.1), 0.05, 0.04, 10, 'WardenDark')
    return finish(mb, 'Warden_Head')


HEAD_CY = 0.17           # the head disc's centre over the neck pivot
HEAD_BITS = (0.0, 0.95, 2.05, 3.1, 4.2, 5.25)  # where the disc breaks (angles round its axis, rad): six uneven wedges


def build_head_bits():
    """The head as it comes apart when its face is shot out (src/world/warden.ts): six wedges of the disc (shell, rim,
    face glass and a piece of the ring lamp each, the cut faces dark and torn), the sensor brow and the lidar bump.
    Built in the head's frame (origin the neck pivot), so each sits where it was; the game spins them about their own
    middles."""
    cy = HEAD_CY
    bits = []
    cuts = list(HEAD_BITS) + [HEAD_BITS[0] + 2 * PI]
    for i in range(len(HEAD_BITS)):
        a0, a1 = cuts[i], cuts[i + 1]
        mb = MB()
        M = T(0, cy, 0)
        # shell, rim bevel: an arc of the disc's side
        mb.lathe([(0.15, -0.06), (0.15, 0.04), (0.138, 0.055)], 8, 'WardenShell', M=M, a0=a0, a1=a1,
                 matfn=lambda j, k: 'WardenGrey' if j == 1 else 'WardenShell')
        # the face (glass), the lamp's arc, the back: flat wedges
        n = 8
        arc = lambda r, z: [(r * math.cos(a0 + (a1 - a0) * k / n), cy + r * math.sin(a0 + (a1 - a0) * k / n), z)
                            for k in range(n + 1)]
        mb.loft([arc(0.138, 0.055), arc(0.112, 0.059)], 'WardenEye', closed=False)
        mb.loft([arc(0.112, 0.058), arc(0.03, 0.058)], 'WardenGlass', closed=False)
        mb.loft([arc(0.15, -0.06), arc(0.03, -0.06)], 'WardenGrey', closed=False)
        # the torn edges: the cut faces, jagged toward the middle
        for a in (a0, a1):
            c, sn = math.cos(a), math.sin(a)
            mb.F([mb.V((0.03 * c, cy + 0.03 * sn, -0.06)), mb.V((0.15 * c, cy + 0.15 * sn, -0.06)),
                  mb.V((0.15 * c, cy + 0.15 * sn, 0.04)), mb.V((0.138 * c, cy + 0.138 * sn, 0.055)),
                  mb.V((0.03 * c, cy + 0.03 * sn, 0.058))], 'WardenDark')
        mb.F([mb.V(p) for p in arc(0.03, -0.06)] + [mb.V(p) for p in reversed(arc(0.03, 0.058))], 'WardenDark')
        mb.fix(list(mb.bm.faces))
        bits.append(finish(mb, f'Warden_HeadBit{i}'))
    mb = MB()
    mb.box((0, cy + 0.15, -0.01), (0.12, 0.03, 0.07), 'WardenGrey', taper=(0.8, 0.8))
    bits.append(finish(mb, f'Warden_HeadBit{len(HEAD_BITS)}'))
    mb = MB()
    mb.cyl((0, cy + 0.02, -0.06), (0, cy + 0.02, -0.1), 0.05, 0.04, 10, 'WardenDark')
    bits.append(finish(mb, f'Warden_HeadBit{len(HEAD_BITS) + 1}'))
    return bits


def build_neck_stump():
    """What's left on the neck when the head's gone: the stalk torn off short, jagged, cables hanging out, a glow in it."""
    mb = MB()
    mb.cyl((0, -0.03, 0), (0, 0.06, 0), 0.042, None, 10, 'WardenDark')
    mb.cyl((0, 0.03, 0), (0, 0.06, 0), 0.05, None, 10, 'WardenSteel')
    # torn metal: shards bent up and out round the rim
    for k, (h, lean) in enumerate(((0.07, 0.3), (0.045, 0.6), (0.09, 0.2), (0.05, 0.5), (0.075, 0.35), (0.04, 0.7))):
        a = 2 * PI * k / 6 + 0.3
        c, sn = math.cos(a), math.sin(a)
        mb.cyl((0.038 * c, 0.055, 0.038 * sn), (0.038 * c + lean * h * c, 0.055 + h, 0.038 * sn + lean * h * sn),
               0.016, 0, 4, 'WardenSteel')
    mb.cyl((0, 0.055, 0), (0, 0.068, 0), 0.026, None, 8, 'WardenGlow')
    # cables hanging out
    mb.sweep([(0.01, 0.06, 0.0), (0.04, 0.1, 0.02), (0.07, 0.08, 0.05), (0.09, 0.03, 0.06)], 0.009, 'WardenDark', 4)
    mb.sweep([(-0.01, 0.06, -0.01), (-0.03, 0.12, -0.03), (-0.06, 0.13, -0.02)], 0.008, 'WardenHazard', 4)
    return finish(mb, 'Warden_NeckStump')


def build_thigh():
    mb = MB()
    # the ball, a pitch actuator out the side
    mb.sphere((0, 0, 0), 0.08, 'WardenGrey', u=12, v=6)
    xcyl(mb, 0.0, 0.1, -0.03, 0, 0.075, 'WardenGrey')
    xcyl(mb, 0.1, 0.11, -0.03, 0, 0.06, 'WardenSteel')
    # the thigh: thick at the hip, tapering to the knee
    rings = [yring(-0.06, 0.16, 0.18), yring(-0.18, 0.19, 0.22, 0.01), yring(-0.38, 0.155, 0.18, 0.005),
             yring(-0.48, 0.12, 0.13)]
    mb.loft(rings, 'WardenShell', cap1=True, capmat='WardenGrey', matfn=lambda i, k: 'WardenGrey' if k in (5, 6) else 'WardenShell')
    mb.loft([yring(-0.11, 0.182, 0.207, 0.006), yring(-0.135, 0.186, 0.212, 0.007)], 'WardenHazard')
    # the knee drum, its cap plate over the front
    xcyl(mb, -0.065, 0.065, -THIGH, 0, 0.068, 'WardenGrey')
    mb.box((0, -THIGH + 0.02, 0.07), (0.1, 0.12, 0.03), 'WardenShell', rot=(0.15, 0, 0))
    # an actuator rod down the back
    mb.cyl((0, -0.12, -0.1), (0, -0.46, -0.07), 0.022, None, 8, 'WardenSteel')
    return finish(mb, 'Warden_Thigh')


def build_shin():
    mb = MB()
    xcyl(mb, -0.05, 0.05, 0, 0, 0.062, 'WardenGrey')
    rings = [yring(-0.05, 0.12, 0.14, -0.01), yring(-0.17, 0.135, 0.18, -0.03), yring(-0.38, 0.1, 0.12, -0.01),
             yring(-0.48, 0.08, 0.095)]
    mb.loft(rings, 'WardenShell', cap1=True, capmat='WardenGrey', matfn=lambda i, k: 'WardenGrey' if k in (5, 6) else 'WardenShell')
    # a shin guard down the front
    mb.box((0, -0.25, 0.065), (0.09, 0.3, 0.025), 'WardenShell', rot=(-0.08, 0, 0))
    mb.box((0, -0.12, 0.082), (0.06, 0.02, 0.01), 'WardenHazard')
    # the ankle drum
    xcyl(mb, -0.055, 0.055, -SHIN, 0, 0.05, 'WardenGrey')
    mb.cyl((0, -0.44, -0.01), (0, -SHIN + 0.02, -0.01), 0.03, None, 8, 'WardenDark')
    return finish(mb, 'Warden_Shin')


def build_foot():
    mb = MB()
    a = ANKLE
    xcyl(mb, -0.035, 0.035, 0, 0, 0.045, 'WardenSteel')
    mb.box((0, -0.04, 0.0), (0.1, 0.06, 0.12), 'WardenGrey')
    # the sole (its underside at -ANKLE), a smooth upper, toes tapering
    mb.box((0, -a + 0.025, 0.045), (0.15, 0.05, 0.31), 'WardenDark', taper=(1, 1))
    mb.box((0, -a + 0.06, 0.06), (0.13, 0.03, 0.25), 'WardenShell', taper=(0.85, 0.85))
    mb.box((0, -a + 0.05, 0.19), (0.12, 0.03, 0.05), 'WardenGrey', taper=(0.8, 0.6))
    return finish(mb, 'Warden_Foot')


def build_upper_arm():
    mb = MB()
    mb.sphere((0, 0, 0), 0.08, 'WardenGrey', u=12, v=6)
    # the shoulder's armour cap, then the arm tapering to the elbow
    mb.sphere((0.02, 0.025, 0), 0.105, 'WardenShell', u=12, v=6, scale=(1.0, 0.75, 1.05))
    rings = [yring(-0.06, 0.12, 0.12), yring(-0.2, 0.115, 0.115), yring(-0.32, 0.09, 0.09)]
    mb.loft(rings, 'WardenShell', cap1=True, capmat='WardenGrey')
    mb.loft([yring(-0.1, 0.123, 0.123), yring(-0.12, 0.123, 0.123)], 'WardenDark')
    xcyl(mb, -0.055, 0.055, -UPPER, 0, 0.055, 'WardenGrey')
    return finish(mb, 'Warden_UpperArm')


def build_forearm():
    """The left forearm, ending in a three-clawed hand."""
    mb = MB()
    rings = [yring(-0.03, 0.1, 0.1), yring(-0.15, 0.115, 0.12, 0.005), yring(-0.3, 0.085, 0.085)]
    mb.loft(rings, 'WardenShell', True, True, capmat='WardenGrey')
    mb.box((0.0, -0.15, 0.0), (0.124, 0.03, 0.124), 'WardenGrey')
    mb.cyl((0, -0.3, 0), (0, -FORE - 0.01, 0), 0.032, None, 8, 'WardenDark')
    # the hand: a palm, two fingers and a thumb, all claws
    mb.box((0, -FORE - 0.05, 0.005), (0.06, 0.09, 0.09), 'WardenGrey', taper=(1, 1.1))
    for x in (-0.017, 0.017):
        mb.sweep([(x, -FORE - 0.09, 0.03), (x, -FORE - 0.15, 0.05), (x, -FORE - 0.2, 0.03)], 0.014, 'WardenSteel', 5)
        mb.cyl((x, -FORE - 0.2, 0.03), (x, -FORE - 0.235, 0.005), 0.012, 0, 5, 'WardenSteel')
    mb.sweep([(0, -FORE - 0.04, -0.04), (0, -FORE - 0.1, -0.06), (0, -FORE - 0.15, -0.04)], 0.014, 'WardenSteel', 5)
    return finish(mb, 'Warden_Forearm')


def build_cannon():
    """The right forearm: a heavy cannon along -Y, the barrel slightly forward of the forearm's line."""
    mb = MB()
    bz = MUZZLE[2]
    xcyl(mb, -0.05, 0.05, 0, 0, 0.052, 'WardenGrey')
    # the housing, armoured on top (+Z, which faces up as it aims) and outside (-X)
    mb.box((0, -0.19, 0.0), (0.15, 0.28, 0.15), 'WardenGrey', taper=(1.0, 1.0))
    mb.box((0, -0.2, 0.085), (0.15, 0.3, 0.025), 'WardenShell')
    mb.box((-0.085, -0.2, 0.0), (0.025, 0.26, 0.14), 'WardenShell')
    mb.box((-0.1, -0.12, 0.0), (0.008, 0.08, 0.06), 'WardenHazard')
    # a capacitor pack on the inside, its cable to the elbow
    mb.cyl((0.09, -0.1, -0.02), (0.09, -0.28, -0.02), 0.035, None, 8, 'WardenDark')
    mb.sweep([(0.09, -0.1, -0.02), (0.07, -0.03, -0.04), (0.04, 0.0, -0.04)], 0.012, 'WardenDark', 4)
    # the shroud with its coils, the barrel, the muzzle brake
    mb.cyl((0, -0.33, bz), (0, -0.5, bz), 0.058, 0.052, 12, 'WardenDark')
    for y in (-0.37, -0.42, -0.47):
        mb.cyl((0, y, bz), (0, y - 0.018, bz), 0.062, None, 12, 'WardenGunGlow')
    mb.cyl((0, -0.5, bz), (0, MUZZLE[1] + 0.03, bz), 0.032, None, 10, 'WardenSteel')
    mb.cyl((0, MUZZLE[1] + 0.05, bz), (0, MUZZLE[1], bz), 0.045, None, 10, 'WardenGrey', cap1=False)
    mb.cyl((0, MUZZLE[1] + 0.001, bz), (0, MUZZLE[1] + 0.03, bz), 0.025, None, 10, 'WardenGunGlow', cap0=False)
    return finish(mb, 'Warden_CannonR')


# ================================================================================================= preview

def basis(y_from, y_to, hint):
    """Rotation putting local -Y along y_from -> y_to and local +Z toward `hint`."""
    y = (Vector(y_from) - Vector(y_to)).normalized()
    z = Vector(hint)
    z = (z - y * z.dot(y)).normalized()
    x = y.cross(z)
    return Matrix((x, y, z)).transposed().to_4x4()


def pose(stride=0.25, aim=True):
    """A pose for the previews: standing in a step (left foot `stride` ahead), the cannon raised forward, the left
    arm in guard. Returns three.js matrices per part, and the pelvis's height."""
    out = []
    # legs: ankle under the hip, `stride` fore/aft; solve the pelvis height for a knee bend
    hip_h = 1.06
    P = T(0, hip_h + ANKLE - HIP_Y - 0.02, 0)
    out.append(('Warden_Pelvis', P))
    for s, dz in ((1, stride), (-1, -stride)):
        side = 'L' if s > 0 else 'R'
        H = Vector((s * HIP_X, HIP_Y, 0))
        A = Vector((s * (HIP_X + 0.02), HIP_Y - (hip_h - 0.02), dz))
        d = (A - H).length
        a = (THIGH ** 2 - SHIN ** 2 + d * d) / (2 * d)
        h = math.sqrt(max(0.0, THIGH ** 2 - a * a))
        dirv = (A - H).normalized()
        fwd = Vector((0, 0, 1))
        perp = (fwd - dirv * fwd.dot(dirv)).normalized()
        K = H + dirv * a + perp * h
        th = P @ T(H) @ basis(H, K, fwd)
        sh = P @ T(K) @ basis(K, A, fwd)
        out += [('Warden_Thigh' + side, th), ('Warden_Shin' + side, sh), ('Warden_Foot' + side, P @ T(A))]
    tor = P @ T(WAIST) @ Ry(0.25)
    out.append(('Warden_Torso', tor))
    out.append(('Warden_Head', tor @ T(NECK) @ Ry(-0.15) @ Rx(0.08)))
    # arms: left in guard (hand before the chest), right aiming forward
    for s in (1, -1):
        Sh = Vector((s * SH_X, SH_Y, SH_Z))
        if s > 0:
            E = Sh + Vector((0.06, -0.3, -0.2)).normalized() * UPPER
            W = E + Vector((-0.4, 0.3, 1)).normalized() * FORE
            out += [('Warden_UpperArmL', tor @ T(Sh) @ basis(Sh, E, (0, 0, 1))),
                    ('Warden_ForearmL', tor @ T(E) @ basis(E, W, (0, 1, 0)))]
        else:
            d = Vector((0.1, 0.05, 1)).normalized() if aim else Vector((0, -1, 0.1)).normalized()
            E = Sh + (d + Vector((-0.08, -0.45, 0))).normalized() * UPPER
            out += [('Warden_UpperArmR', tor @ T(Sh) @ basis(Sh, E, (0, 1, 0.3))),
                    ('Warden_CannonR', tor @ T(E) @ basis(E, E + d, (0, 1, 0)))]
    return out


def place(src, M3, coll):
    o = src.copy()
    o.hide_render = False
    coll.objects.link(o)
    o.matrix_world = C @ M3 @ C.inverted()
    return o


def render_previews(parts, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    scene = bpy.context.scene
    for engine in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
        try:
            scene.render.engine = engine
            break
        except TypeError:
            continue
    scene.render.resolution_x, scene.render.resolution_y = 900, 1000
    scene.view_settings.view_transform = 'Standard'
    for o in parts.values():
        o.hide_render = True
    bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, 0))
    ground = bpy.context.active_object
    gm = bpy.data.materials.new('ground')
    gm.use_nodes = True
    gm.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value = (*lin(0xc46a24), 1)
    gm.node_tree.nodes.get('Principled BSDF').inputs['Roughness'].default_value = 1.0
    ground.data.materials.append(gm)
    world = scene.world or bpy.data.worlds.new('world')
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (*lin(0xe07b28), 1)
    bg.inputs['Strength'].default_value = 0.8
    sd = bpy.data.lights.new('sun', 'SUN')
    sd.energy = 4.0
    sd.color = (1.0, 0.8, 0.6)
    sun = bpy.data.objects.new('sun', sd)
    sun.rotation_euler = (math.radians(90 - 30), 0, math.radians(-140))
    scene.collection.objects.link(sun)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    scene.collection.objects.link(cam)
    scene.camera = cam

    def look(pos3, target3, lens):
        p = C @ Vector(pos3)
        t = C @ Vector(target3)
        cam.location = p
        cam.rotation_euler = (t - p).to_track_quat('-Z', 'Y').to_euler()
        cam.data.lens = lens

    def shoot(name):
        scene.render.filepath = os.path.join(out_dir, name)
        bpy.ops.render.render(write_still=True)

    coll = bpy.data.collections.new('rig')
    scene.collection.children.link(coll)
    for name, M in pose():
        place(parts[name], M, coll)
    # a player-sized post for scale
    hm = bpy.data.materials.new('human')
    hm.use_nodes = True
    hm.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value = (0.05, 0.15, 0.6, 1)
    bpy.ops.mesh.primitive_cube_add(size=1)
    human = bpy.context.active_object
    human.scale = (0.45, 0.3, 1.8)
    human.location = C @ Vector((-1.3, 0.9, -0.6))
    human.data.materials.append(hm)
    look((3.6, 2.0, 4.6), (0, 1.25, 0), 42)
    shoot('warden_34.png')
    look((5.6, 1.4, 0.0), (0, 1.2, 0), 42)
    shoot('warden_side.png')
    human.hide_render = True
    look((-3.4, 2.2, -4.2), (0, 1.3, 0), 42)
    shoot('warden_rear.png')
    look((0.9, 2.3, 1.9), (0, 2.0, 0.1), 40)
    shoot('warden_head.png')


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=os.path.join(ROOT, 'public', 'models'))
    ap.add_argument('--preview', default=None, help='directory for PNG previews')
    args = ap.parse_args(argv)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    for name, spec in MATERIALS.items():
        make_material(name, *spec)

    parts = {'Warden_Pelvis': build_pelvis(), 'Warden_Torso': build_torso(), 'Warden_Head': build_head(),
             'Warden_ForearmL': build_forearm(), 'Warden_CannonR': build_cannon(), 'Warden_NeckStump': build_neck_stump()}
    for b in build_head_bits():
        parts[b.name] = b
    parts['Warden_ForearmL'].name = parts['Warden_ForearmL'].data.name = 'Warden_ForearmL'
    for build in (build_thigh, build_shin, build_foot, build_upper_arm):
        left = build()
        base = left.name
        left.name = left.data.name = base + 'L'
        parts[base + 'L'] = left
        parts[base + 'R'] = mirrored(left, base + 'R')

    os.makedirs(args.out, exist_ok=True)
    export_glb(list(parts.values()), os.path.join(args.out, 'warden.glb'))
    total = 0
    for o in parts.values():
        bb = [C.inverted() @ Vector(c) for c in o.bound_box]
        lo = [min(v[i] for v in bb) for i in range(3)]
        hi = [max(v[i] for v in bb) for i in range(3)]
        if not o.name.startswith(('Warden_HeadBit', 'Warden_NeckStump')):
            total += tri_count(o)
        print(f'{o.name}: tris={tri_count(o)} bbox x {lo[0]:.2f}..{hi[0]:.2f} y {lo[1]:.2f}..{hi[1]:.2f} '
              f'z {lo[2]:.2f}..{hi[2]:.2f}')
    print(f'assembled warden tris: {total}')

    if args.preview:
        render_previews(parts, os.path.abspath(args.preview))


main()
