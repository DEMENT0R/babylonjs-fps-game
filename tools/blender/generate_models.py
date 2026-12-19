"""Generate ETERNAL FRONTIER glTF/GLB assets procedurally with Blender.

Run headless:
  blender --background --factory-startup --python tools/blender/generate_models.py

Outputs to public/assets/models/. Models are authored as rigid node hierarchies with
named joints (torso, head, jaw, armL, armR, legL, legR) and NLA clips (Idle, Walk,
Attack, Stagger). Material names are semantic roles consumed by the web skin system.
"""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path

import bpy

ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "public" / "assets" / "models"
PI = math.pi
rad = math.radians


def srgb_to_linear(channel: float) -> float:
    if channel <= 0.04045:
        return channel / 12.92
    return ((channel + 0.055) / 1.055) ** 2.4


def hex_linear(value: str) -> tuple[float, float, float, float]:
    clean = value.lstrip("#")
    r, g, b = (int(clean[i : i + 2], 16) / 255.0 for i in (0, 2, 4))
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b), 1.0)


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = 60
    scene.render.fps = 24


def make_material(
    name: str,
    color: str,
    metallic: float = 0.2,
    roughness: float = 0.55,
    emission: str | None = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    existing = bpy.data.materials.get(name)
    if existing is not None:
        return existing
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    material.diffuse_color = hex_linear(color)
    bsdf = material.node_tree.nodes.get("Principled BSDF")
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = hex_linear(color)
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
        emission_input = bsdf.inputs.get("Emission Color") or bsdf.inputs.get("Emission")
        if emission is not None and emission_input is not None:
            emission_input.default_value = hex_linear(emission)
            strength_input = bsdf.inputs.get("Emission Strength")
            if strength_input is not None:
                strength_input.default_value = emission_strength
    return material


# Material names are semantic roles: the runtime skin remaps them by role.
PALETTE = {
    "flesh": ("#55656e", 0.06, 0.62, None, 0.0),
    "fleshDark": ("#29353b", 0.08, 0.68, None, 0.0),
    "fleshLight": ("#80929b", 0.05, 0.58, None, 0.0),
    "armor": ("#202a31", 0.62, 0.44, None, 0.0),
    "armorLight": ("#46545f", 0.70, 0.40, None, 0.0),
    "metal": ("#3b4c56", 0.82, 0.36, None, 0.0),
    "metalDark": ("#1b242a", 0.68, 0.48, None, 0.0),
    "accent": ("#c9a227", 0.78, 0.34, None, 0.0),
    "glow": ("#6dffb0", 0.0, 0.25, "#6dffb0", 3.0),
    "bone": ("#d8d0ba", 0.08, 0.56, None, 0.0),
    "cloth": ("#3c1522", 0.03, 0.86, None, 0.0),
    "dark": ("#101418", 0.40, 0.58, None, 0.0),
    "wood": ("#3a281d", 0.05, 0.70, None, 0.0),
}


# Clean sci-fi "UAC tech" palette: white/chrome plating, holographic teal, amber accents.
# Material names stay semantic roles so the runtime skin remaps them like any other asset.
TECH_PALETTE = {
    "flesh": ("#4a5a63", 0.34, 0.5, None, 0.0),
    "fleshDark": ("#212a31", 0.3, 0.62, None, 0.0),
    "fleshLight": ("#9fb6c4", 0.4, 0.4, None, 0.0),
    "armor": ("#dfe8ec", 0.34, 0.32, None, 0.0),
    "armorLight": ("#f5fafc", 0.6, 0.18, None, 0.0),
    "metal": ("#8fa0ab", 0.86, 0.3, None, 0.0),
    "metalDark": ("#1a232b", 0.7, 0.46, None, 0.0),
    "accent": ("#f5a623", 0.72, 0.3, None, 0.0),
    "glow": ("#3fe0d0", 0.0, 0.25, "#3fe0d0", 3.0),
    "bone": ("#d7e2e8", 0.3, 0.45, None, 0.0),
    "cloth": ("#16222c", 0.05, 0.86, None, 0.0),
    "dark": ("#0a0f13", 0.4, 0.55, None, 0.0),
    "wood": ("#2b353d", 0.06, 0.6, None, 0.0),
}


def materials() -> dict[str, bpy.types.Material]:
    result = {}
    for name, (color, metallic, roughness, emissive, strength) in PALETTE.items():
        result[name] = make_material(name, color, metallic, roughness, emissive, strength)
    return result


def tech_materials() -> dict[str, bpy.types.Material]:
    result = {}
    for name, (color, metallic, roughness, emissive, strength) in TECH_PALETTE.items():
        result[name] = make_material(name, color, metallic, roughness, emissive, strength)
    return result


def _finish(obj, name, parent, loc, rot, mat, smooth=False):
    obj.name = name
    if obj.data is not None:
        obj.data.name = name
        if mat is not None:
            obj.data.materials.append(mat)
        if smooth:
            for polygon in obj.data.polygons:
                polygon.use_smooth = True
    if parent is not None:
        obj.parent = parent
    obj.location = loc
    obj.rotation_mode = "XYZ"
    obj.rotation_euler = rot
    return obj


def _apply_modifier(obj, modifier) -> None:
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=modifier.name)


def _apply_scale(obj) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)


def empty(name, parent=None, loc=(0.0, 0.0, 0.0), rot=(0.0, 0.0, 0.0)):
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    obj.empty_display_type = "PLAIN_AXES"
    obj.empty_display_size = 0.1
    if parent is not None:
        obj.parent = parent
    obj.location = loc
    obj.rotation_mode = "XYZ"
    obj.rotation_euler = rot
    return obj


def box(name, parent, loc, size, mat, rot=(0.0, 0.0, 0.0), bevel=0.02):
    bpy.ops.mesh.primitive_cube_add(size=1.0)
    obj = bpy.context.object
    obj.scale = size
    _apply_scale(obj)
    if bevel > 0:
        modifier = obj.modifiers.new("bevel", "BEVEL")
        modifier.width = min(bevel, min(size) * 0.32)
        modifier.segments = 2
        modifier.limit_method = "ANGLE"
        _apply_modifier(obj, modifier)
    return _finish(obj, name, parent, loc, rot, mat)


def sphere(name, parent, loc, scale, mat, rot=(0.0, 0.0, 0.0), segments=16, rings=10):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings, radius=1.0)
    obj = bpy.context.object
    obj.scale = scale
    _apply_scale(obj)
    return _finish(obj, name, parent, loc, rot, mat, smooth=True)


def cyl(
    name,
    parent,
    loc,
    radius,
    depth,
    mat,
    rot=(0.0, 0.0, 0.0),
    radius2=None,
    vertices=12,
    smooth=True,
):
    bpy.ops.mesh.primitive_cone_add(
        vertices=vertices,
        radius1=radius,
        radius2=radius if radius2 is None else radius2,
        depth=depth,
    )
    obj = bpy.context.object
    return _finish(obj, name, parent, loc, rot, mat, smooth=smooth)


def cone(name, parent, loc, radius, depth, mat, rot=(0.0, 0.0, 0.0), vertices=10):
    return cyl(name, parent, loc, radius, depth, mat, rot=rot, radius2=0.0001, vertices=vertices, smooth=False)


def torus(name, parent, loc, major, minor, mat, rot=(0.0, 0.0, 0.0), major_segments=20):
    bpy.ops.mesh.primitive_torus_add(
        major_radius=major,
        minor_radius=minor,
        major_segments=major_segments,
        minor_segments=8,
    )
    obj = bpy.context.object
    return _finish(obj, name, parent, loc, rot, mat, smooth=True)


# ---------------------------------------------------------------------------
# Animation helpers (NLA tracks merged by track name on glTF export)
# ---------------------------------------------------------------------------


def add_clip(obj, clip: str, frame_end: int, rot=None, loc=None) -> None:
    rest_rot = tuple(obj.rotation_euler)
    rest_loc = tuple(obj.location)
    obj.animation_data_create()
    action = bpy.data.actions.new(f"{obj.name}_{clip}")
    obj.animation_data.action = action
    if rot:
        for frame, value in rot:
            obj.rotation_euler = value
            obj.keyframe_insert("rotation_euler", frame=frame)
    if loc:
        # Location keys are authored as offsets from the joint's rest position; keep the
        # rest offset (e.g. torso z=1.0) so authored clips never collapse the hierarchy.
        for frame, value in loc:
            obj.location = (rest_loc[0] + value[0], rest_loc[1] + value[1], rest_loc[2] + value[2])
            obj.keyframe_insert("location", frame=frame)
    obj.animation_data.action = None
    obj.rotation_euler = rest_rot
    obj.location = rest_loc
    track = obj.animation_data.nla_tracks.new()
    track.name = clip
    strip = track.strips.new(clip, 1, action)
    strip.frame_start = 1
    strip.frame_end = frame_end
    strip.action_frame_start = 1
    strip.action_frame_end = frame_end
    track.mute = True


def add_humanoid_clips(torso, head, jaw, armL, armR, legL, legR, sword: bool = False) -> None:
    # Idle
    add_clip(torso, "Idle", 60, rot=[(1, (0, 0, 0)), (30, (rad(1.5), 0, 0)), (60, (0, 0, 0))],
             loc=[(1, (0, 0, 0)), (30, (0, 0, 0.025)), (60, (0, 0, 0))])
    add_clip(head, "Idle", 60, rot=[(1, (0, 0, 0)), (18, (0, 0, rad(7))), (40, (0, 0, rad(-6))), (60, (0, 0, 0))])
    add_clip(armL, "Idle", 60, rot=[(1, (0, rad(5), 0)), (30, (rad(4), rad(8), 0)), (60, (0, rad(5), 0))])
    add_clip(armR, "Idle", 60, rot=[(1, (0, rad(-5), 0)), (30, (rad(-4), rad(-8), 0)), (60, (0, rad(-5), 0))])
    add_clip(jaw, "Idle", 60, rot=[(1, (rad(3), 0, 0)), (30, (rad(8), 0, 0)), (60, (rad(3), 0, 0))])

    # Walk (24-frame loop)
    add_clip(legL, "Walk", 25, rot=[(1, (rad(32), 0, 0)), (7, (0, 0, 0)), (13, (rad(-32), 0, 0)), (19, (0, 0, 0)), (25, (rad(32), 0, 0))])
    add_clip(legR, "Walk", 25, rot=[(1, (rad(-32), 0, 0)), (7, (0, 0, 0)), (13, (rad(32), 0, 0)), (19, (0, 0, 0)), (25, (rad(-32), 0, 0))])
    add_clip(armL, "Walk", 25, rot=[(1, (rad(-24), rad(6), 0)), (7, (0, rad(6), 0)), (13, (rad(24), rad(6), 0)), (19, (0, rad(6), 0)), (25, (rad(-24), rad(6), 0))])
    add_clip(armR, "Walk", 25, rot=[(1, (rad(24), rad(-6), 0)), (7, (0, rad(-6), 0)), (13, (rad(-24), rad(-6), 0)), (19, (0, rad(-6), 0)), (25, (rad(24), rad(-6), 0))])
    add_clip(torso, "Walk", 25, rot=[(1, (rad(5), 0, rad(4))), (7, (rad(5), 0, 0)), (13, (rad(5), 0, rad(-4))), (19, (rad(5), 0, 0)), (25, (rad(5), 0, rad(4)))],
             loc=[(1, (0, 0, 0)), (7, (0, 0, 0.035)), (13, (0, 0, 0)), (19, (0, 0, 0.035)), (25, (0, 0, 0))])
    add_clip(head, "Walk", 25, rot=[(1, (rad(-4), 0, 0)), (25, (rad(-4), 0, 0))])

    # Attack (windup -> strike -> recover)
    add_clip(armR, "Attack", 22, rot=[
        (1, (0, rad(-8), 0)),
        (7, (rad(-95), rad(-18), 0)),
        (11, (rad(-138), rad(-10), 0)),
        (16, (rad(18), rad(-4), 0)),
        (22, (0, rad(-8), 0)),
    ])
    add_clip(armL, "Attack", 22, rot=[
        (1, (0, rad(8), 0)),
        (7, (rad(-45), rad(28), 0)),
        (11, (rad(-78), rad(34), 0)),
        (16, (rad(10), rad(12), 0)),
        (22, (0, rad(8), 0)),
    ])
    add_clip(torso, "Attack", 22, rot=[
        (1, (0, 0, 0)),
        (7, (rad(-10), 0, rad(14))),
        (11, (rad(18), 0, rad(-18))),
        (16, (rad(5), 0, rad(-6))),
        (22, (0, 0, 0)),
    ], loc=[(1, (0, 0, 0)), (7, (0, 0.05, 0)), (11, (0, -0.13, 0.02)), (16, (0, -0.04, 0)), (22, (0, 0, 0))])
    add_clip(legL, "Attack", 22, rot=[(1, (0, 0, 0)), (7, (rad(15), 0, 0)), (11, (rad(24), 0, 0)), (16, (rad(8), 0, 0)), (22, (0, 0, 0))])
    add_clip(legR, "Attack", 22, rot=[(1, (0, 0, 0)), (7, (rad(-15), 0, 0)), (11, (rad(-22), 0, 0)), (16, (rad(-8), 0, 0)), (22, (0, 0, 0))])
    add_clip(jaw, "Attack", 22, rot=[(1, (rad(4), 0, 0)), (7, (rad(22), 0, 0)), (11, (rad(30), 0, 0)), (16, (rad(10), 0, 0)), (22, (rad(4), 0, 0))])

    # Stagger (loopable)
    add_clip(torso, "Stagger", 30, rot=[
        (1, (rad(-16), 0, rad(5))),
        (10, (rad(-21), 0, rad(-6))),
        (20, (rad(-14), 0, rad(3))),
        (30, (rad(-16), 0, rad(5))),
    ], loc=[(1, (0, 0.04, 0)), (10, (0, 0.07, 0.02)), (20, (0, 0.04, 0)), (30, (0, 0.04, 0))])
    add_clip(armL, "Stagger", 30, rot=[(1, (rad(12), rad(34), 0)), (10, (rad(-24), rad(44), 0)), (20, (rad(6), rad(36), 0)), (30, (rad(12), rad(34), 0))])
    add_clip(armR, "Stagger", 30, rot=[(1, (rad(-14), rad(-32), 0)), (10, (rad(20), rad(-42), 0)), (20, (rad(-8), rad(-34), 0)), (30, (rad(-14), rad(-32), 0))])
    add_clip(head, "Stagger", 30, rot=[(1, (rad(-8), 0, rad(10))), (10, (rad(-4), 0, rad(-14))), (20, (rad(-8), 0, rad(8))), (30, (rad(-8), 0, rad(10)))])
    add_clip(jaw, "Stagger", 30, rot=[(1, (rad(24), 0, 0)), (10, (rad(16), 0, 0)), (20, (rad(26), 0, 0)), (30, (rad(24), 0, 0))])
    add_clip(legL, "Stagger", 30, rot=[(1, (rad(8), 0, 0)), (10, (rad(12), 0, 0)), (20, (rad(8), 0, 0)), (30, (rad(8), 0, 0))])
    add_clip(legR, "Stagger", 30, rot=[(1, (rad(-8), 0, 0)), (10, (rad(-12), 0, 0)), (20, (rad(-8), 0, 0)), (30, (rad(-8), 0, 0))])

    if sword:
        # Heroic two-handed-ish sword follow-through on the right arm.
        add_clip(armR, "Attack", 22, rot=[
            (1, (0, rad(-8), 0)),
            (7, (rad(-112), rad(-26), 0)),
            (11, (rad(-155), rad(8), 0)),
            (16, (rad(24), rad(-2), 0)),
            (22, (0, rad(-8), 0)),
        ])


# ---------------------------------------------------------------------------
# Humanoid demons / hero
# ---------------------------------------------------------------------------


def build_humanoid(asset_id: str, variant: str) -> None:
    reset_scene()
    m = materials()
    rig = empty("rig")
    if variant == "hero":
        rig.scale = (1.08, 1.08, 1.08)
        bulk = 1.10
        horn_style = "crest"
        sword = True
        pawn = 1.0
    elif variant == "imp":
        bulk = 0.92
        horn_style = "curved"
        sword = False
        pawn = 0.92
    else:  # hellKnight
        rig.scale = (1.30, 1.30, 1.30)
        bulk = 1.20
        horn_style = "great"
        sword = False
        pawn = 1.25

    prefix = asset_id
    torso = empty("torso", rig, (0, 0, 1.0))
    legL = empty("legL", rig, (-0.22 * bulk, 0, 0.94))
    legR = empty("legR", rig, (0.22 * bulk, 0, 0.94))
    head = empty("head", torso, (0, -0.02, 0.91))
    jaw = empty("jaw", head, (0, -0.04, -0.07))
    armL = empty("armL", torso, (-0.42 * bulk - 0.02, 0, 0.66))
    armR = empty("armR", torso, (0.42 * bulk + 0.02, 0, 0.66))

    # Torso.
    sphere(f"{prefix}_pelvis", torso, (0, 0, 0.0), (0.25 * bulk, 0.18, 0.16), m["armor"])
    torus(f"{prefix}_belt", torso, (0, 0, 0.1), 0.22 * bulk, 0.035, m["armorLight"])
    box(f"{prefix}_belt_buckle", torso, (0, -0.2 * bulk, 0.1), (0.14, 0.06, 0.12), m["accent"], bevel=0.02)
    sphere(f"{prefix}_abdomen", torso, (0, 0, 0.25), (0.25 * bulk, 0.17, 0.19), m["fleshDark"])
    box(f"{prefix}_abs", torso, (0, -0.17, 0.25), (0.22 * bulk, 0.06, 0.22), m["armor"], bevel=0.02)
    sphere(f"{prefix}_chest", torso, (0, 0, 0.52), (0.34 * bulk, 0.23 * bulk, 0.27), m["flesh"])
    box(f"{prefix}_chest_plate", torso, (0, -0.21 * bulk, 0.55), (0.46 * bulk, 0.12, 0.32), m["armor"], rot=(rad(-4), 0, 0), bevel=0.04)
    for sign in (-1, 1):
        box(f"{prefix}_chest_side_{sign}", torso, (sign * 0.25 * bulk, -0.13 * bulk, 0.55), (0.13, 0.11, 0.28), m["armorLight"], rot=(0, 0, sign * 0.35), bevel=0.025)
        box(f"{prefix}_rib_{sign}", torso, (sign * 0.17 * bulk, -0.21 * bulk, 0.34), (0.12, 0.05, 0.05), m["metal"], rot=(0, 0, sign * 0.3), bevel=0.01)
        box(f"{prefix}_rib_low_{sign}", torso, (sign * 0.15 * bulk, -0.2 * bulk, 0.26), (0.1, 0.04, 0.04), m["metal"], rot=(0, 0, sign * 0.28), bevel=0.01)
    torus(f"{prefix}_collar", torso, (0, -0.01, 0.74), 0.18 * bulk, 0.05, m["armorLight"])
    sphere(f"{prefix}_core", torso, (0, -0.29 * bulk, 0.55), (0.07, 0.035, 0.07), m["glow"], segments=12, rings=8)
    torus(f"{prefix}_core_ring", torso, (0, -0.28 * bulk, 0.55), 0.085, 0.014, m["glow"], rot=(PI / 2, 0, 0), major_segments=16)
    box(f"{prefix}_backpack", torso, (0, 0.19 * bulk, 0.5), (0.36 * bulk, 0.18, 0.34), m["metalDark"], bevel=0.035)
    for sign in (-1, 1):
        cyl(f"{prefix}_exhaust_{sign}", torso, (sign * 0.1 * bulk, 0.29 * bulk, 0.63), 0.035, 0.36, m["metal"], vertices=10)
        cyl(f"{prefix}_exhaust_tip_{sign}", torso, (sign * 0.1 * bulk, 0.29 * bulk, 0.82), 0.045, 0.05, m["glow"], vertices=10)
    for i in range(3):
        cone(f"{prefix}_spine_{i}", torso, (0, 0.22 * bulk, 0.36 + i * 0.15), 0.055, 0.22 - i * 0.02, m["bone"], rot=(rad(-58), 0, 0))
    if variant == "imp":
        # Segmented tail curling behind the body.
        cyl(f"{prefix}_tail_1", torso, (0.12, 0.25, 0.02), 0.085, 0.32, m["fleshDark"], rot=(rad(64), 0, rad(-24)), radius2=0.06)
        cyl(f"{prefix}_tail_2", torso, (0.24, 0.48, 0.04), 0.06, 0.32, m["fleshDark"], rot=(PI / 2, 0, rad(-45)), radius2=0.04)
        cone(f"{prefix}_tail_tip", torso, (0.36, 0.69, 0.05), 0.055, 0.24, m["bone"], rot=(PI / 2, 0, rad(-58)))
        box(f"{prefix}_loincloth", torso, (0, -0.19 * bulk, -0.08), (0.16, 0.05, 0.34), m["cloth"], rot=(rad(8), 0, 0), bevel=0.02)
    elif variant == "hellKnight":
        box(f"{prefix}_tabard", torso, (0, -0.2 * bulk, -0.12), (0.22, 0.05, 0.48), m["cloth"], rot=(rad(6), 0, 0), bevel=0.02)
        for sign in (-1, 1):
            box(f"{prefix}_hip_plate_{sign}", torso, (sign * 0.27 * bulk, 0.0, -0.02), (0.16, 0.3, 0.28), m["armorLight"], rot=(0, 0, sign * 0.25), bevel=0.03)
    else:
        box(f"{prefix}_tabard", torso, (0, -0.2 * bulk, -0.12), (0.18, 0.05, 0.44), m["cloth"], rot=(rad(6), 0, 0), bevel=0.02)
        box(f"{prefix}_chest_sigil", torso, (0, -0.275 * bulk, 0.55), (0.22, 0.03, 0.2), m["accent"], rot=(rad(-4), 0, 0), bevel=0.015)
        box(f"{prefix}_chest_sigil_core", torso, (0, -0.295 * bulk, 0.55), (0.1, 0.025, 0.1), m["glow"], bevel=0.01)

    # Legs.
    for sign, leg in ((-1, legL), (1, legR)):
        sphere(f"{prefix}_hip_{sign}", leg, (0, 0, 0), (0.16, 0.16, 0.15), m["fleshDark"])
        cyl(f"{prefix}_thigh_{sign}", leg, (0, 0, -0.22), 0.14, 0.42, m["flesh"], radius2=0.11)
        box(f"{prefix}_thigh_plate_{sign}", leg, (0, -0.105, -0.23), (0.19, 0.08, 0.3), m["armorLight"], rot=(rad(-4), 0, 0), bevel=0.025)
        sphere(f"{prefix}_knee_{sign}", leg, (0, -0.03, -0.46), (0.11, 0.115, 0.11), m["armor"])
        cone(f"{prefix}_knee_spike_{sign}", leg, (0, -0.15, -0.46), 0.05, 0.17, m["bone"], rot=(PI / 2, 0, 0))
        cyl(f"{prefix}_shin_{sign}", leg, (0, 0.01, -0.68), 0.105, 0.42, m["armor"], radius2=0.085)
        box(f"{prefix}_greave_{sign}", leg, (0, -0.085, -0.69), (0.16, 0.07, 0.28), m["metal"], rot=(rad(-3), 0, 0), bevel=0.02)
        box(f"{prefix}_boot_{sign}", leg, (0, -0.08, -0.92), (0.21, 0.36, 0.13), m["armorLight"], bevel=0.03)
        for toe in (-0.07, 0.0, 0.07):
            cone(f"{prefix}_toe_{sign}_{toe}", leg, (toe, -0.28, -0.92), 0.036, 0.18, m["bone"], rot=(PI / 2, 0, 0), vertices=8)

    # Head.
    sphere(f"{prefix}_skull", head, (0, 0, 0), (0.17, 0.18, 0.19), m["fleshDark"])
    box(f"{prefix}_brow", head, (0, -0.03, 0.09), (0.35, 0.29, 0.13), m["armor"], bevel=0.045)
    box(f"{prefix}_crown", head, (0, 0.01, 0.17), (0.16, 0.24, 0.08), m["armorLight"], bevel=0.03)
    for sign in (-1, 1):
        box(f"{prefix}_cheek_{sign}", head, (sign * 0.14, -0.07, -0.02), (0.07, 0.17, 0.15), m["armor"], bevel=0.025)
    if variant == "hero":
        box(f"{prefix}_visor", head, (0, -0.18, 0.035), (0.27, 0.045, 0.045), m["glow"], bevel=0.01)
        box(f"{prefix}_crest", head, (0, 0.03, 0.22), (0.06, 0.25, 0.13), m["accent"], rot=(rad(-12), 0, 0), bevel=0.015)
        box(f"{prefix}_jaw_guard", jaw, (0, -0.07, -0.02), (0.26, 0.2, 0.09), m["armorLight"], bevel=0.025)
    else:
        for sign in (-1, 1):
            sphere(f"{prefix}_eye_{sign}", head, (sign * 0.085, -0.175, 0.035), (0.04, 0.025, 0.022), m["glow"], segments=10, rings=6)
        box(f"{prefix}_lower_jaw", jaw, (0, -0.06, -0.02), (0.24, 0.2, 0.075), m["fleshDark"], rot=(rad(4), 0, 0), bevel=0.02)
        for x in (-0.08, -0.025, 0.025, 0.08):
            cone(f"{prefix}_fang_{x}", jaw, (x, -0.14, 0.0), 0.025, 0.095, m["bone"], vertices=6)
        for x in (-0.075, 0.075):
            cone(f"{prefix}_upper_fang_{x}", head, (x, -0.16, -0.08), 0.028, 0.12, m["bone"], rot=(PI, 0, 0), vertices=6)
    if horn_style == "curved":
        for sign in (-1, 1):
            cyl(f"{prefix}_horn_base_{sign}", head, (sign * 0.15, 0.02, 0.15), 0.06, 0.26, m["bone"], rot=(rad(12), 0, sign * 0.52), radius2=0.04)
            cone(f"{prefix}_horn_tip_{sign}", head, (sign * 0.27, 0.08, 0.33), 0.042, 0.27, m["bone"], rot=(rad(-8), 0, sign * 0.78))
    elif horn_style == "great":
        for sign in (-1, 1):
            cyl(f"{prefix}_horn_base_{sign}", head, (sign * 0.2, 0.03, 0.16), 0.085, 0.32, m["bone"], rot=(rad(-16), 0, sign * 0.5), radius2=0.058)
            cyl(f"{prefix}_horn_mid_{sign}", head, (sign * 0.37, 0.13, 0.31), 0.058, 0.34, m["bone"], rot=(rad(-32), 0, sign * 0.82), radius2=0.04)
            cone(f"{prefix}_horn_tip_{sign}", head, (sign * 0.58, 0.28, 0.4), 0.04, 0.34, m["bone"], rot=(rad(-46), 0, sign * 1.05))
    elif horn_style == "crest":
        for sign in (-1, 1):
            cyl(f"{prefix}_fin_{sign}", head, (sign * 0.19, 0.06, 0.14), 0.035, 0.25, m["accent"], rot=(rad(-25), 0, sign * 0.28), radius2=0.015)

    # Arms.
    for sign, arm in ((-1, armL), (1, armR)):
        is_sword_arm = sword and sign == 1
        shoulder_scale = (0.17 * bulk, 0.17 * bulk, 0.17 * bulk)
        sphere(f"{prefix}_shoulder_{sign}", arm, (0, 0, 0), shoulder_scale, m["flesh"])
        pauldron_scale = (0.22 * bulk, 0.22 * bulk, 0.17 * bulk) if variant != "hellKnight" else (0.27, 0.26, 0.21)
        sphere(f"{prefix}_pauldron_{sign}", arm, (sign * 0.04, 0, 0.05), pauldron_scale, m["armor"])
        box(f"{prefix}_pauldron_trim_{sign}", arm, (sign * 0.05, 0, 0.15), (0.28 * bulk, 0.25 * bulk, 0.055), m["armorLight"], bevel=0.02)
        cone(f"{prefix}_pauldron_spike_{sign}", arm, (sign * 0.16 * bulk, 0, 0.16), 0.06 if variant != "hellKnight" else 0.075, 0.25 if variant != "hellKnight" else 0.34, m["bone"], rot=(0, 0, sign * -0.5))
        cyl(f"{prefix}_upper_arm_{sign}", arm, (0, 0, -0.23), 0.115 * bulk, 0.36, m["flesh"], radius2=0.095 * bulk)
        sphere(f"{prefix}_elbow_{sign}", arm, (0, -0.01, -0.43), (0.105 * bulk, 0.11, 0.105 * bulk), m["armor"])
        cyl(f"{prefix}_forearm_{sign}", arm, (0, -0.015, -0.63), 0.12 * bulk, 0.38, m["armor"], radius2=0.095 * bulk)
        box(f"{prefix}_bracer_{sign}", arm, (0, -0.085, -0.67), (0.19 * bulk, 0.1, 0.25), m["armorLight"], rot=(rad(-3), 0, 0), bevel=0.025)
        sphere(f"{prefix}_fist_{sign}", arm, (0, -0.03, -0.88), (0.145 * bulk, 0.155 * bulk, 0.135 * bulk), m["armor"])
        if is_sword_arm:
            cyl(f"{prefix}_sword_grip", arm, (0, -0.04, -0.98), 0.04, 0.28, m["metalDark"], vertices=10)
            box(f"{prefix}_sword_guard", arm, (0, -0.04, -1.12), (0.32, 0.07, 0.06), m["accent"], bevel=0.015)
            box(f"{prefix}_sword_blade", arm, (0, -0.04, -1.37), (0.13, 0.04, 0.46), m["metal"], bevel=0.015)
            box(f"{prefix}_sword_edge", arm, (0, -0.066, -1.37), (0.04, 0.018, 0.42), m["glow"], bevel=0.008)
            box(f"{prefix}_sword_tip", arm, (0, -0.04, -1.65), (0.07, 0.035, 0.1), m["metal"], rot=(rad(0), 0, 0), bevel=0.01)
        else:
            for i, x in enumerate((-0.075, 0, 0.075)):
                cone(f"{prefix}_claw_{sign}_{i}", arm, (x * bulk, -0.07, -1.0), 0.028, 0.18 if variant != "hellKnight" else 0.22, m["bone"], rot=(PI, 0, 0), vertices=7)
            if variant == "hellKnight":
                for i, x in enumerate((-0.09, 0.0, 0.09)):
                    cone(f"{prefix}_knuckle_{sign}_{i}", arm, (x, -0.17, -0.86), 0.04, 0.17, m["bone"], rot=(PI / 2, 0, 0), vertices=7)

    add_humanoid_clips(torso, head, jaw, armL, armR, legL, legR, sword=sword)
    export_asset(asset_id)


# ---------------------------------------------------------------------------
# Floating orb demon (Cacodemon skin)
# ---------------------------------------------------------------------------


def build_cacodemon(asset_id: str) -> None:
    reset_scene()
    m = materials()
    rig = empty("rig")
    torso = empty("torso", rig, (0, 0, 1.35))
    jaw = empty("jaw", torso, (0, -0.5, -0.28))
    armL = empty("armL", torso, (-0.78, 0, -0.05))
    armR = empty("armR", torso, (0.78, 0, -0.05))

    # Body.
    sphere(f"{asset_id}_body", torso, (0, 0, 0), (0.94, 0.84, 0.88), m["flesh"])
    sphere(f"{asset_id}_body_under", torso, (0, 0.04, -0.34), (0.72, 0.62, 0.46), m["fleshDark"])
    # Armored crown / bands.
    torus(f"{asset_id}_crown_ring", torso, (0, 0.05, 0.52), 0.55, 0.06, m["armorLight"])
    for x in (-0.52, -0.26, 0, 0.26, 0.52):
        box(f"{asset_id}_crown_plate_{x}", torso, (x, 0.16, 0.68 - abs(x) * 0.2), (0.2, 0.24, 0.12), m["armor"], rot=(rad(-18), 0, 0), bevel=0.025)
    for sign in (-1, 1):
        cone(f"{asset_id}_horn_{sign}", torso, (sign * 0.5, 0.02, 0.72), 0.13, 0.52, m["bone"], rot=(rad(-16), 0, sign * 0.62))
        cone(f"{asset_id}_back_spike_{sign}", torso, (sign * 0.42, 0.48, 0.2), 0.09, 0.42, m["bone"], rot=(rad(-68), 0, sign * 0.24))
    for x in (-0.22, 0, 0.22):
        cone(f"{asset_id}_back_spike_{x}", torso, (x, 0.66, 0.35), 0.1, 0.4, m["bone"], rot=(rad(-78), 0, 0))
    # Giant eye.
    sphere(f"{asset_id}_eye_white", torso, (0, -0.73, 0.06), (0.36, 0.17, 0.34), m["glow"], segments=20, rings=12)
    sphere(f"{asset_id}_iris", torso, (0, -0.86, 0.06), (0.16, 0.06, 0.16), m["glow"], segments=16, rings=10)
    sphere(f"{asset_id}_pupil", torso, (0, -0.9, 0.06), (0.065, 0.035, 0.095), m["dark"], segments=12, rings=8)
    torus(f"{asset_id}_eye_rim", torso, (0, -0.76, 0.06), 0.38, 0.06, m["fleshDark"], rot=(PI / 2, 0, 0), major_segments=24)
    # Mouth cavity and upper fangs.
    sphere(f"{asset_id}_mouth", torso, (0, -0.64, -0.24), (0.52, 0.26, 0.31), m["dark"])
    for i, x in enumerate((-0.36, -0.26, -0.16, -0.06, 0.06, 0.16, 0.26, 0.36)):
        cone(f"{asset_id}_upper_fang_{i}", torso, (x, -0.84, -0.1 - abs(x) * 0.06), 0.045, 0.18, m["bone"], rot=(PI, 0, 0), vertices=8)
    # Jaw.
    sphere(f"{asset_id}_jaw_mass", jaw, (0, 0, 0), (0.55, 0.23, 0.3), m["fleshDark"])
    for i, x in enumerate((-0.36, -0.24, -0.12, 0, 0.12, 0.24, 0.36)):
        cone(f"{asset_id}_lower_fang_{i}", jaw, (x, -0.28, 0.18 - abs(x) * 0.06), 0.045, 0.17, m["bone"], vertices=8)
    box(f"{asset_id}_jaw_plate", jaw, (0, -0.26, -0.12), (0.48, 0.08, 0.12), m["armor"], bevel=0.02)
    # Tentacles.
    for sign, arm in ((-1, armL), (1, armR)):
        sphere(f"{asset_id}_arm_root_{sign}", arm, (0, 0, 0), (0.2, 0.2, 0.2), m["fleshDark"])
        for strand, (dx, dy) in enumerate(((0.0, -0.12), (0.12, 0.13), (-0.1, 0.15))):
            cyl(f"{asset_id}_tentacle_{sign}_{strand}_a", arm, (sign * (dx + 0.08), dy, -0.2), 0.13, 0.42, m["fleshDark"], rot=(rad(8), sign * 0.24, 0), radius2=0.09)
            cyl(f"{asset_id}_tentacle_{sign}_{strand}_b", arm, (sign * (dx + 0.18), dy + 0.08, -0.52), 0.09, 0.38, m["flesh"], rot=(rad(-12), sign * 0.42, 0), radius2=0.055)
            sphere(f"{asset_id}_tentacle_joint_{sign}_{strand}", arm, (sign * (dx + 0.14), dy + 0.04, -0.36), (0.11, 0.11, 0.11), m["flesh"])
            cone(f"{asset_id}_tentacle_claw_{sign}_{strand}", arm, (sign * (dx + 0.28), dy + 0.12, -0.74), 0.05, 0.2, m["bone"], rot=(rad(-12), sign * 0.62, 0), vertices=7)

    # Idle.
    add_clip(torso, "Idle", 60, rot=[(1, (rad(-2), 0, 0)), (30, (rad(3), 0, rad(3))), (60, (rad(-2), 0, 0))],
             loc=[(1, (0, 0, 0)), (30, (0, 0, 0.07)), (60, (0, 0, 0))])
    add_clip(jaw, "Idle", 60, rot=[(1, (rad(3), 0, 0)), (30, (rad(9), 0, 0)), (60, (rad(3), 0, 0))])
    add_clip(armL, "Idle", 60, rot=[(1, (rad(6), rad(6), 0)), (30, (rad(-6), rad(14), 0)), (60, (rad(6), rad(6), 0))])
    add_clip(armR, "Idle", 60, rot=[(1, (rad(-6), rad(-6), 0)), (30, (rad(6), rad(-14), 0)), (60, (rad(-6), rad(-6), 0))])

    # Walk: tentacles paddle, body bobs.
    add_clip(torso, "Walk", 25, rot=[(1, (rad(4), 0, rad(3))), (7, (rad(8), 0, 0)), (13, (rad(4), 0, rad(-3))), (19, (rad(8), 0, 0)), (25, (rad(4), 0, rad(3)))],
             loc=[(1, (0, 0, 0.02)), (7, (0, 0, 0.1)), (13, (0, 0, 0.02)), (19, (0, 0, 0.1)), (25, (0, 0, 0.02))])
    for sign, arm in ((-1, armL), (1, armR)):
        add_clip(arm, "Walk", 25, rot=[
            (1, (rad(-24), sign * rad(8), 0)),
            (7, (rad(18), sign * rad(16), 0)),
            (13, (rad(28), sign * rad(8), 0)),
            (19, (rad(-16), sign * rad(16), 0)),
            (25, (rad(-24), sign * rad(8), 0)),
        ])
    add_clip(jaw, "Walk", 25, rot=[(1, (rad(8), 0, 0)), (13, (rad(16), 0, 0)), (25, (rad(8), 0, 0))])

    # Attack: jaw opens, tentacles lunge.
    add_clip(torso, "Attack", 22, rot=[
        (1, (0, 0, 0)),
        (7, (rad(-14), 0, rad(-5))),
        (11, (rad(20), 0, rad(5))),
        (16, (rad(8), 0, 0)),
        (22, (0, 0, 0)),
    ], loc=[(1, (0, 0, 0)), (7, (0, 0.12, 0.08)), (11, (0, -0.2, 0.02)), (16, (0, -0.06, 0)), (22, (0, 0, 0))])
    add_clip(jaw, "Attack", 22, rot=[(1, (rad(4), 0, 0)), (7, (rad(38), 0, 0)), (11, (rad(46), 0, 0)), (16, (rad(14), 0, 0)), (22, (rad(4), 0, 0))])
    add_clip(armL, "Attack", 22, rot=[(1, (0, rad(8), 0)), (7, (rad(-56), rad(24), 0)), (11, (rad(-78), rad(34), 0)), (16, (rad(-18), rad(18), 0)), (22, (0, rad(8), 0))])
    add_clip(armR, "Attack", 22, rot=[(1, (0, rad(-8), 0)), (7, (rad(-56), rad(-24), 0)), (11, (rad(-78), rad(-34), 0)), (16, (rad(-18), rad(-18), 0)), (22, (0, rad(-8), 0))])

    # Stagger: rolls from side to side.
    add_clip(torso, "Stagger", 30, rot=[
        (1, (rad(8), 0, rad(10))),
        (10, (rad(-10), 0, rad(-14))),
        (20, (rad(6), 0, rad(8))),
        (30, (rad(8), 0, rad(10))),
    ], loc=[(1, (0, 0, 0)), (10, (0, 0.05, 0.06)), (20, (0, 0, 0)), (30, (0, 0, 0))])
    add_clip(jaw, "Stagger", 30, rot=[(1, (rad(35), 0, 0)), (10, (rad(25), 0, 0)), (20, (rad(38), 0, 0)), (30, (rad(35), 0, 0))])
    add_clip(armL, "Stagger", 30, rot=[(1, (rad(-24), rad(48), 0)), (10, (rad(12), rad(26), 0)), (20, (rad(-18), rad(42), 0)), (30, (rad(-24), rad(48), 0))])
    add_clip(armR, "Stagger", 30, rot=[(1, (rad(24), rad(-48), 0)), (10, (rad(-12), rad(-26), 0)), (20, (rad(18), rad(-42), 0)), (30, (rad(24), rad(-48), 0))])

    export_asset(asset_id)


# ---------------------------------------------------------------------------
# Clean sci-fi "UAC tech" humanoids (hero / imp / hellKnight variants)
# ---------------------------------------------------------------------------


def build_tech_humanoid(asset_id: str, variant: str) -> None:
    reset_scene()
    m = tech_materials()
    rig = empty("rig")
    if variant == "hero":
        rig.scale = (1.08, 1.08, 1.08)
        bulk = 1.06
        sword = True
    elif variant == "imp":
        bulk = 0.92
        sword = False
    else:  # hellKnight
        rig.scale = (1.3, 1.3, 1.3)
        bulk = 1.2
        sword = False

    prefix = asset_id
    torso = empty("torso", rig, (0, 0, 1.0))
    legL = empty("legL", rig, (-0.2 * bulk, 0, 0.94))
    legR = empty("legR", rig, (0.2 * bulk, 0, 0.94))
    head = empty("head", torso, (0, -0.02, 0.91))
    jaw = empty("jaw", head, (0, -0.04, -0.05))
    armL = empty("armL", torso, (-0.4 * bulk - 0.02, 0, 0.68))
    armR = empty("armR", torso, (0.4 * bulk + 0.02, 0, 0.68))

    # Torso: angular white carapace with a glowing reactor core.
    sphere(f"{prefix}_pelvis", torso, (0, 0, 0.0), (0.24 * bulk, 0.17, 0.15), m["armor"])
    box(f"{prefix}_belt", torso, (0, -0.18 * bulk, 0.08), (0.24 * bulk, 0.07, 0.2), m["metal"], bevel=0.025)
    box(f"{prefix}_abdomen", torso, (0, 0, 0.26), (0.23 * bulk, 0.15, 0.18), m["fleshDark"], bevel=0.03)
    box(f"{prefix}_chest", torso, (0, 0, 0.55), (0.4 * bulk, 0.22 * bulk, 0.3), m["flesh"], bevel=0.05)
    box(f"{prefix}_chest_plate", torso, (0, -0.2 * bulk, 0.58), (0.46 * bulk, 0.1, 0.3), m["armor"], rot=(rad(-4), 0, 0), bevel=0.035)
    box(f"{prefix}_chest_plate_lower", torso, (0, -0.17 * bulk, 0.4), (0.4 * bulk, 0.08, 0.24), m["armorLight"], rot=(rad(6), 0, 0), bevel=0.03)
    for sign in (-1, 1):
        box(f"{prefix}_pectoral_{sign}", torso, (sign * 0.2 * bulk, -0.19 * bulk, 0.58), (0.14, 0.07, 0.22), m["armorLight"], rot=(0, 0, sign * 0.3), bevel=0.02)
    torus(f"{prefix}_core_ring", torso, (0, -0.28 * bulk, 0.52), 0.085, 0.016, m["accent"], rot=(PI / 2, 0, 0), major_segments=16)
    sphere(f"{prefix}_core", torso, (0, -0.29 * bulk, 0.52), (0.08, 0.035, 0.08), m["glow"], segments=12, rings=8)
    for sign in (-1, 1):
        box(f"{prefix}_vent_{sign}", torso, (sign * 0.12 * bulk, 0.26 * bulk, 0.6), (0.1, 0.1, 0.24), m["metal"], rot=(0, sign * 0.3, 0), bevel=0.02)
        cyl(f"{prefix}_vent_grill_{sign}", torso, (sign * 0.12 * bulk, 0.33 * bulk, 0.6), 0.02, 0.18, m["metalDark"], vertices=8)
    box(f"{prefix}_backpack", torso, (0, 0.19 * bulk, 0.5), (0.32 * bulk, 0.16, 0.3), m["metalDark"], bevel=0.03)
    for sign in (-1, 1):
        cyl(f"{prefix}_thruster_{sign}", torso, (sign * 0.09 * bulk, 0.27 * bulk, 0.74), 0.035, 0.3, m["metal"], vertices=10)
        cyl(f"{prefix}_thruster_tip_{sign}", torso, (sign * 0.09 * bulk, 0.27 * bulk, 0.9), 0.042, 0.05, m["glow"], vertices=10)
    # Carapace fins along the spine.
    for i in range(3):
        box(f"{prefix}_fin_{i}", torso, (0, 0.21 * bulk, 0.34 + i * 0.16), (0.06, 0.2, 0.03), m["armorLight"], rot=(rad(-46), 0, 0), bevel=0.012)

    if variant == "imp":
        box(f"{prefix}_loincloth", torso, (0, -0.18 * bulk, -0.1), (0.14, 0.05, 0.3), m["cloth"], rot=(rad(8), 0, 0), bevel=0.015)
    elif variant == "hellKnight":
        box(f"{prefix}_tabard", torso, (0, -0.19 * bulk, -0.14), (0.2, 0.05, 0.44), m["cloth"], rot=(rad(6), 0, 0), bevel=0.02)
        for sign in (-1, 1):
            box(f"{prefix}_hip_plate_{sign}", torso, (sign * 0.25 * bulk, 0.0, -0.04), (0.14, 0.28, 0.24), m["armorLight"], rot=(0, 0, sign * 0.22), bevel=0.03)
    else:
        box(f"{prefix}_tabard", torso, (0, -0.18 * bulk, -0.14), (0.16, 0.05, 0.4), m["cloth"], rot=(rad(6), 0, 0), bevel=0.02)
        box(f"{prefix}_chest_sigil", torso, (0, -0.28 * bulk, 0.58), (0.2, 0.025, 0.16), m["accent"], rot=(rad(-4), 0, 0), bevel=0.012)

    # Legs: clean greaves.
    for sign, leg in ((-1, legL), (1, legR)):
        sphere(f"{prefix}_hip_{sign}", leg, (0, 0, 0), (0.15, 0.15, 0.14), m["fleshDark"])
        cyl(f"{prefix}_thigh_{sign}", leg, (0, 0, -0.22), 0.13, 0.4, m["flesh"], radius2=0.1)
        box(f"{prefix}_thigh_plate_{sign}", leg, (0, -0.1, -0.24), (0.17, 0.07, 0.26), m["armorLight"], rot=(rad(-4), 0, 0), bevel=0.02)
        sphere(f"{prefix}_knee_{sign}", leg, (0, -0.03, -0.46), (0.1, 0.105, 0.1), m["armor"])
        cyl(f"{prefix}_shin_{sign}", leg, (0, 0.01, -0.68), 0.1, 0.42, m["armor"], radius2=0.08)
        box(f"{prefix}_greave_{sign}", leg, (0, -0.08, -0.69), (0.14, 0.06, 0.26), m["metal"], rot=(rad(-3), 0, 0), bevel=0.018)
        box(f"{prefix}_boot_{sign}", leg, (0, -0.07, -0.92), (0.2, 0.34, 0.12), m["armorLight"], bevel=0.025)

    # Head: sealed visor, no mouth; antenna fins for the hero.
    sphere(f"{prefix}_skull", head, (0, 0, 0), (0.16, 0.17, 0.18), m["fleshDark"])
    box(f"{prefix}_brow", head, (0, -0.03, 0.09), (0.34, 0.26, 0.12), m["armor"], bevel=0.04)
    box(f"{prefix}_visor", head, (0, -0.17, 0.03), (0.26, 0.045, 0.05), m["glow"], bevel=0.01)
    for sign in (-1, 1):
        box(f"{prefix}_cheek_{sign}", head, (sign * 0.14, -0.06, -0.02), (0.06, 0.15, 0.14), m["armorLight"], bevel=0.02)
        cyl(f"{prefix}_fin_{sign}", head, (sign * 0.17, 0.05, 0.14), 0.03, 0.22, m["accent"], rot=(rad(-22), 0, sign * 0.3), radius2=0.012)
    if variant == "hero":
        box(f"{prefix}_crown", head, (0, 0.02, 0.17), (0.14, 0.22, 0.08), m["armorLight"], bevel=0.025)
    else:
        box(f"{prefix}_jaw_guard", jaw, (0, -0.05, -0.02), (0.22, 0.16, 0.08), m["metalDark"], bevel=0.02)
        for x in (-0.06, 0.0, 0.06):
            cone(f"{prefix}_mandible_{x}", jaw, (x, -0.11, 0.0), 0.024, 0.08, m["bone"], vertices=6)

    # Arms: plating plus an energy blade for the hero, claws otherwise.
    for sign, arm in ((-1, armL), (1, armR)):
        is_sword_arm = sword and sign == 1
        sphere(f"{prefix}_shoulder_{sign}", arm, (0, 0, 0), (0.16 * bulk, 0.16 * bulk, 0.16 * bulk), m["flesh"])
        sphere(f"{prefix}_pauldron_{sign}", arm, (sign * 0.04, 0, 0.04), (0.2 * bulk, 0.2 * bulk, 0.15 * bulk), m["armor"])
        box(f"{prefix}_pauldron_trim_{sign}", arm, (sign * 0.05, 0, 0.13), (0.26 * bulk, 0.22 * bulk, 0.05), m["armorLight"], bevel=0.018)
        cyl(f"{prefix}_upper_arm_{sign}", arm, (0, 0, -0.23), 0.11 * bulk, 0.34, m["flesh"], radius2=0.09 * bulk)
        sphere(f"{prefix}_elbow_{sign}", arm, (0, -0.01, -0.42), (0.1 * bulk, 0.105, 0.1 * bulk), m["armor"])
        cyl(f"{prefix}_forearm_{sign}", arm, (0, -0.015, -0.62), 0.11 * bulk, 0.36, m["armor"], radius2=0.09 * bulk)
        box(f"{prefix}_bracer_{sign}", arm, (0, -0.08, -0.66), (0.17 * bulk, 0.09, 0.22), m["armorLight"], rot=(rad(-3), 0, 0), bevel=0.02)
        sphere(f"{prefix}_fist_{sign}", arm, (0, -0.03, -0.86), (0.13 * bulk, 0.14 * bulk, 0.12 * bulk), m["armor"])
        if is_sword_arm:
            cyl(f"{prefix}_blade_grip", arm, (0, -0.04, -0.98), 0.038, 0.26, m["metalDark"], vertices=10)
            box(f"{prefix}_blade_guard", arm, (0, -0.04, -1.12), (0.3, 0.06, 0.055), m["accent"], bevel=0.012)
            box(f"{prefix}_blade", arm, (0, -0.04, -1.4), (0.11, 0.035, 0.5), m["glow"], bevel=0.01)
            box(f"{prefix}_blade_tip", arm, (0, -0.04, -1.68), (0.05, 0.03, 0.08), m["glow"], bevel=0.008)
        else:
            for i, x in enumerate((-0.07, 0, 0.07)):
                cone(f"{prefix}_claw_{sign}_{i}", arm, (x * bulk, -0.07, -0.98), 0.026, 0.16, m["bone"], rot=(PI, 0, 0), vertices=7)

    add_humanoid_clips(torso, head, jaw, armL, armR, legL, legR, sword=sword)
    export_asset(asset_id)


def build_tech_cacodemon(asset_id: str) -> None:
    reset_scene()
    m = tech_materials()
    rig = empty("rig")
    torso = empty("torso", rig, (0, 0, 1.35))
    jaw = empty("jaw", torso, (0, -0.5, -0.28))
    armL = empty("armL", torso, (-0.78, 0, -0.05))
    armR = empty("armR", torso, (0.78, 0, -0.05))

    # Sleek sensor-drone body.
    sphere(f"{asset_id}_body", torso, (0, 0, 0), (0.94, 0.84, 0.88), m["armor"])
    sphere(f"{asset_id}_body_under", torso, (0, 0.04, -0.34), (0.72, 0.62, 0.46), m["fleshDark"])
    torus(f"{asset_id}_equator", torso, (0, 0.05, 0.1), 0.86, 0.05, m["metal"], rot=(PI / 2, 0, 0), major_segments=24)
    for x in (-0.52, -0.26, 0, 0.26, 0.52):
        box(f"{asset_id}_panel_{x}", torso, (x, 0.15, 0.66 - abs(x) * 0.18), (0.16, 0.2, 0.08), m["armorLight"], rot=(rad(-18), 0, 0), bevel=0.02)
        if x in (-0.52, 0, 0.52):
            sphere(f"{asset_id}_node_{x}", torso, (x, 0.22, 0.78 - abs(x) * 0.12), (0.05, 0.05, 0.05), m["glow"], segments=10, rings=6)
    for sign in (-1, 1):
        cone(f"{asset_id}_antenna_{sign}", torso, (sign * 0.46, 0.02, 0.7), 0.09, 0.4, m["metalDark"], rot=(rad(-16), 0, sign * 0.5))
        cyl(f"{asset_id}_antenna_tip_{sign}", torso, (sign * 0.6, 0.12, 0.86), 0.03, 0.1, m["glow"], vertices=8)
    # Single central sensor eye with holographic iris.
    sphere(f"{asset_id}_eye_white", torso, (0, -0.73, 0.06), (0.36, 0.17, 0.34), m["glow"], segments=20, rings=12)
    sphere(f"{asset_id}_iris", torso, (0, -0.86, 0.06), (0.16, 0.06, 0.16), m["accent"], segments=16, rings=10)
    sphere(f"{asset_id}_pupil", torso, (0, -0.9, 0.06), (0.06, 0.035, 0.09), m["dark"], segments=12, rings=8)
    torus(f"{asset_id}_eye_rim", torso, (0, -0.76, 0.06), 0.38, 0.06, m["metal"], rot=(PI / 2, 0, 0), major_segments=24)
    # Underside intake and lower clamp.
    sphere(f"{asset_id}_mouth", torso, (0, -0.64, -0.24), (0.52, 0.26, 0.31), m["dark"])
    for i, x in enumerate((-0.32, -0.22, -0.12, -0.02, 0.08, 0.18, 0.28, 0.38)):
        cone(f"{asset_id}_upper_fang_{i}", torso, (x, -0.84, -0.1 - abs(x) * 0.05), 0.04, 0.16, m["bone"], rot=(PI, 0, 0), vertices=8)
    sphere(f"{asset_id}_jaw_mass", jaw, (0, 0, 0), (0.55, 0.23, 0.3), m["fleshDark"])
    for i, x in enumerate((-0.36, -0.24, -0.12, 0, 0.12, 0.24, 0.36)):
        cone(f"{asset_id}_lower_fang_{i}", jaw, (x, -0.28, 0.18 - abs(x) * 0.06), 0.04, 0.15, m["bone"], vertices=8)
    box(f"{asset_id}_jaw_plate", jaw, (0, -0.26, -0.12), (0.48, 0.08, 0.12), m["armorLight"], bevel=0.02)
    # Manipulator arms instead of tentacles.
    for sign, arm in ((-1, armL), (1, armR)):
        sphere(f"{asset_id}_arm_root_{sign}", arm, (0, 0, 0), (0.18, 0.18, 0.18), m["fleshDark"])
        cyl(f"{asset_id}_arm_upper_{sign}", arm, (sign * 0.08, 0, -0.2), 0.12, 0.36, m["armor"], rot=(rad(8), sign * 0.2, 0), radius2=0.09)
        sphere(f"{asset_id}_arm_elbow_{sign}", arm, (sign * 0.14, 0, -0.4), (0.1, 0.1, 0.1), m["armor"])
        cyl(f"{asset_id}_arm_lower_{sign}", arm, (sign * 0.2, 0.02, -0.6), 0.08, 0.34, m["metal"], rot=(rad(-12), sign * 0.36, 0), radius2=0.05)
        for i, x in enumerate((-0.05, 0, 0.05)):
            cone(f"{asset_id}_claw_{sign}_{i}", arm, (sign * (0.26 + x), 0.05, -0.78), 0.04, 0.16, m["bone"], rot=(rad(-12), sign * 0.6, 0), vertices=7)

    # Idle.
    add_clip(torso, "Idle", 60, rot=[(1, (rad(-2), 0, 0)), (30, (rad(3), 0, rad(3))), (60, (rad(-2), 0, 0))],
             loc=[(1, (0, 0, 0)), (30, (0, 0, 0.07)), (60, (0, 0, 0))])
    add_clip(jaw, "Idle", 60, rot=[(1, (rad(3), 0, 0)), (30, (rad(9), 0, 0)), (60, (rad(3), 0, 0))])
    add_clip(armL, "Idle", 60, rot=[(1, (rad(6), rad(6), 0)), (30, (rad(-6), rad(14), 0)), (60, (rad(6), rad(6), 0))])
    add_clip(armR, "Idle", 60, rot=[(1, (rad(-6), rad(-6), 0)), (30, (rad(6), rad(-14), 0)), (60, (rad(-6), rad(-6), 0))])

    # Walk: arms paddle, body bobs.
    add_clip(torso, "Walk", 25, rot=[(1, (rad(4), 0, rad(3))), (7, (rad(8), 0, 0)), (13, (rad(4), 0, rad(-3))), (19, (rad(8), 0, 0)), (25, (rad(4), 0, rad(3)))],
             loc=[(1, (0, 0, 0.02)), (7, (0, 0, 0.1)), (13, (0, 0, 0.02)), (19, (0, 0, 0.1)), (25, (0, 0, 0.02))])
    for sign, arm in ((-1, armL), (1, armR)):
        add_clip(arm, "Walk", 25, rot=[
            (1, (rad(-24), sign * rad(8), 0)),
            (7, (rad(18), sign * rad(16), 0)),
            (13, (rad(28), sign * rad(8), 0)),
            (19, (rad(-16), sign * rad(16), 0)),
            (25, (rad(-24), sign * rad(8), 0)),
        ])
    add_clip(jaw, "Walk", 25, rot=[(1, (rad(8), 0, 0)), (13, (rad(16), 0, 0)), (25, (rad(8), 0, 0))])

    # Attack: clamp opens, arms lunge.
    add_clip(torso, "Attack", 22, rot=[
        (1, (0, 0, 0)),
        (7, (rad(-14), 0, rad(-5))),
        (11, (rad(20), 0, rad(5))),
        (16, (rad(8), 0, 0)),
        (22, (0, 0, 0)),
    ], loc=[(1, (0, 0, 0)), (7, (0, 0.12, 0.08)), (11, (0, -0.2, 0.02)), (16, (0, -0.06, 0)), (22, (0, 0, 0))])
    add_clip(jaw, "Attack", 22, rot=[(1, (rad(4), 0, 0)), (7, (rad(38), 0, 0)), (11, (rad(46), 0, 0)), (16, (rad(14), 0, 0)), (22, (rad(4), 0, 0))])
    add_clip(armL, "Attack", 22, rot=[(1, (0, rad(8), 0)), (7, (rad(-56), rad(24), 0)), (11, (rad(-78), rad(34), 0)), (16, (rad(-18), rad(18), 0)), (22, (0, rad(8), 0))])
    add_clip(armR, "Attack", 22, rot=[(1, (0, rad(-8), 0)), (7, (rad(-56), rad(-24), 0)), (11, (rad(-78), rad(-34), 0)), (16, (rad(-18), rad(-18), 0)), (22, (0, rad(-8), 0))])

    # Stagger: rolls from side to side.
    add_clip(torso, "Stagger", 30, rot=[
        (1, (rad(8), 0, rad(10))),
        (10, (rad(-10), 0, rad(-14))),
        (20, (rad(6), 0, rad(8))),
        (30, (rad(8), 0, rad(10))),
    ], loc=[(1, (0, 0, 0)), (10, (0, 0.05, 0.06)), (20, (0, 0, 0)), (30, (0, 0, 0))])
    add_clip(jaw, "Stagger", 30, rot=[(1, (rad(35), 0, 0)), (10, (rad(25), 0, 0)), (20, (rad(38), 0, 0)), (30, (rad(35), 0, 0))])
    add_clip(armL, "Stagger", 30, rot=[(1, (rad(-24), rad(48), 0)), (10, (rad(12), rad(26), 0)), (20, (rad(-18), rad(42), 0)), (30, (rad(-24), rad(48), 0))])
    add_clip(armR, "Stagger", 30, rot=[(1, (rad(24), rad(-48), 0)), (10, (rad(-12), rad(-26), 0)), (20, (rad(18), rad(-42), 0)), (30, (rad(24), rad(-48), 0))])

    export_asset(asset_id)


# ---------------------------------------------------------------------------
# Environment props
# ---------------------------------------------------------------------------


def env_pillar(asset_id: str) -> None:
    reset_scene()
    m = materials()
    rig = empty("rig")
    box(f"{asset_id}_base", rig, (0, 0, 0.16), (1.25, 1.25, 0.32), m["metalDark"], bevel=0.04)
    box(f"{asset_id}_base_step", rig, (0, 0, 0.42), (1.02, 1.02, 0.2), m["armorLight"], bevel=0.035)
    box(f"{asset_id}_shaft", rig, (0, 0, 1.6), (0.64, 0.64, 2.3), m["armor"], bevel=0.045)
    box(f"{asset_id}_shaft_inner", rig, (0, 0, 1.6), (0.74, 0.28, 1.85), m["metalDark"], bevel=0.025)
    for sign in (-1, 1):
        box(f"{asset_id}_rune_front_{sign}", rig, (sign * 0.37, -0.02, 1.62), (0.05, 0.16, 1.72), m["glow"], bevel=0.012)
        box(f"{asset_id}_rune_side_{sign}", rig, (-0.02, sign * 0.37, 1.62), (0.16, 0.05, 1.72), m["glow"], bevel=0.012)
        box(f"{asset_id}_shaft_rib_{sign}", rig, (sign * 0.33, sign * 0.33, 1.55), (0.1, 0.1, 2.15), m["metal"], rot=(0, 0, sign * 0.02), bevel=0.02)
    for z in (0.9, 2.35):
        torus(f"{asset_id}_band_{z}", rig, (0, 0, z), 0.43, 0.055, m["metal"], major_segments=4)
    box(f"{asset_id}_capital_a", rig, (0, 0, 2.86), (1.02, 1.02, 0.22), m["metalDark"], bevel=0.035)
    box(f"{asset_id}_capital_b", rig, (0, 0, 3.06), (1.3, 1.3, 0.22), m["armorLight"], bevel=0.04)
    box(f"{asset_id}_cap_top", rig, (0, 0, 3.22), (0.86, 0.86, 0.1), m["accent"], bevel=0.025)
    sphere(f"{asset_id}_orb", rig, (0, 0, 3.42), (0.22, 0.22, 0.24), m["glow"], segments=16, rings=10)
    torus(f"{asset_id}_orb_ring", rig, (0, 0, 3.42), 0.31, 0.035, m["accent"], rot=(PI / 2, 0, 0))
    for sign in (-1, 1):
        for other in (-1, 1):
            cone(f"{asset_id}_corner_spike_{sign}_{other}", rig, (sign * 0.44, other * 0.44, 3.34), 0.075, 0.38, m["bone"], rot=(0, 0, sign * other * -0.2))
    export_asset(asset_id)


def env_barrier(asset_id: str) -> None:
    reset_scene()
    m = materials()
    rig = empty("rig")
    for sign in (-1, 1):
        box(f"{asset_id}_foot_{sign}", rig, (sign * 1.05, 0, 0.12), (0.42, 1.15, 0.24), m["metalDark"], bevel=0.035)
        box(f"{asset_id}_post_{sign}", rig, (sign * 0.95, 0.08, 0.74), (0.24, 0.34, 1.12), m["armor"], rot=(rad(-8), 0, 0), bevel=0.035)
        cone(f"{asset_id}_spike_{sign}", rig, (sign * 0.95, 0.08, 1.44), 0.11, 0.36, m["bone"], rot=(rad(-8), 0, 0))
    box(f"{asset_id}_plate_front", rig, (0, -0.22, 0.74), (2.55, 0.16, 0.86), m["armorLight"], rot=(rad(-10), 0, 0), bevel=0.045)
    box(f"{asset_id}_plate_back", rig, (0, 0.22, 0.7), (2.3, 0.14, 0.7), m["armor"], rot=(rad(8), 0, 0), bevel=0.035)
    box(f"{asset_id}_glow_strip", rig, (0, -0.33, 0.9), (1.72, 0.045, 0.09), m["glow"], bevel=0.015)
    box(f"{asset_id}_glow_strip_low", rig, (0, -0.29, 0.58), (1.25, 0.045, 0.055), m["glow"], bevel=0.012)
    box(f"{asset_id}_top_rail", rig, (0, 0.0, 1.07), (2.05, 0.46, 0.14), m["metalDark"], bevel=0.03)
    for x in (-0.7, 0, 0.7):
        box(f"{asset_id}_chevron_{x}", rig, (x, -0.325, 0.74), (0.34, 0.05, 0.12), m["accent"], rot=(0, rad(26), 0), bevel=0.015)
        cone(f"{asset_id}_top_spike_{x}", rig, (x, 0.04, 1.31), 0.08, 0.32, m["bone"], rot=(0, 0, 0))
    export_asset(asset_id)


def env_cover(asset_id: str) -> None:
    reset_scene()
    m = materials()
    rig = empty("rig")
    box(f"{asset_id}_base", rig, (0, 0, 0.12), (2.7, 0.96, 0.24), m["metalDark"], bevel=0.04)
    box(f"{asset_id}_shield", rig, (0, -0.1, 0.72), (2.2, 0.24, 1.08), m["armor"], rot=(rad(-13), 0, 0), bevel=0.05)
    box(f"{asset_id}_shield_face", rig, (0, -0.27, 0.76), (1.86, 0.09, 0.72), m["armorLight"], rot=(rad(-13), 0, 0), bevel=0.035)
    box(f"{asset_id}_glow", rig, (0, -0.335, 0.9), (1.3, 0.04, 0.085), m["glow"], rot=(rad(-13), 0, 0), bevel=0.015)
    box(f"{asset_id}_accent_band", rig, (0, -0.34, 0.6), (1.55, 0.045, 0.07), m["accent"], rot=(rad(-13), 0, 0), bevel=0.015)
    for sign in (-1, 1):
        box(f"{asset_id}_brace_{sign}", rig, (sign * 1.0, 0.28, 0.46), (0.2, 0.56, 0.74), m["metal"], rot=(rad(24), 0, 0), bevel=0.035)
        cone(f"{asset_id}_spike_{sign}", rig, (sign * 1.02, -0.02, 1.38), 0.1, 0.36, m["bone"], rot=(rad(-8), 0, sign * 0.12))
        box(f"{asset_id}_side_wing_{sign}", rig, (sign * 1.18, -0.05, 0.7), (0.22, 0.5, 0.82), m["metalDark"], rot=(rad(-10), 0, sign * 0.14), bevel=0.035)
    export_asset(asset_id)


def env_altar(asset_id: str) -> None:
    reset_scene()
    m = materials()
    rig = empty("rig")
    box(f"{asset_id}_step_low", rig, (0, 0, 0.11), (2.3, 2.3, 0.22), m["metalDark"], bevel=0.045)
    box(f"{asset_id}_step_mid", rig, (0, 0, 0.35), (1.8, 1.8, 0.26), m["armor"], bevel=0.045)
    box(f"{asset_id}_top", rig, (0, 0, 0.68), (1.42, 1.42, 0.38), m["armorLight"], bevel=0.045)
    box(f"{asset_id}_top_slab", rig, (0, 0, 0.91), (1.62, 1.62, 0.1), m["metalDark"], bevel=0.03)
    for sign in (-1, 1):
        box(f"{asset_id}_rune_front_{sign}", rig, (sign * 0.34, -0.72, 0.68), (0.16, 0.05, 0.26), m["glow"], bevel=0.012)
        box(f"{asset_id}_rune_side_{sign}", rig, (-0.72, sign * 0.34, 0.68), (0.05, 0.16, 0.26), m["glow"], bevel=0.012)
        for other in (-1, 1):
            box(f"{asset_id}_corner_post_{sign}_{other}", rig, (sign * 0.82, other * 0.82, 0.66), (0.22, 0.22, 0.94), m["armor"], bevel=0.03)
            cone(f"{asset_id}_corner_spike_{sign}_{other}", rig, (sign * 0.82, other * 0.82, 1.28), 0.11, 0.4, m["bone"])
    torus(f"{asset_id}_ring", rig, (0, 0, 1.02), 0.5, 0.06, m["accent"], rot=(PI / 2, 0, 0), major_segments=24)
    sphere(f"{asset_id}_orb", rig, (0, 0, 1.34), (0.3, 0.3, 0.32), m["glow"], segments=20, rings=12)
    sphere(f"{asset_id}_orb_core", rig, (0, 0, 1.34), (0.1, 0.1, 0.22), m["dark"], segments=12, rings=8)
    torus(f"{asset_id}_orb_ring_a", rig, (0, 0, 1.34), 0.42, 0.035, m["glow"], rot=(PI / 2, 0, 0), major_segments=24)
    torus(f"{asset_id}_orb_ring_b", rig, (0, 0, 1.34), 0.42, 0.03, m["accent"], rot=(0, PI / 2, 0), major_segments=24)
    for sign in (-1, 1):
        box(f"{asset_id}_candle_{sign}", rig, (sign * 0.62, -0.55, 1.05), (0.14, 0.14, 0.3), m["bone"], bevel=0.02)
        sphere(f"{asset_id}_flame_{sign}", rig, (sign * 0.62, -0.55, 1.27), (0.07, 0.07, 0.12), m["glow"], segments=10, rings=6)
    export_asset(asset_id)


def env_crate(asset_id: str) -> None:
    reset_scene()
    m = materials()
    rig = empty("rig")
    box(f"{asset_id}_body", rig, (0, 0, 0.62), (1.14, 1.14, 1.16), m["armor"], bevel=0.055)
    box(f"{asset_id}_lid", rig, (0, 0, 1.17), (1.22, 1.22, 0.14), m["metalDark"], bevel=0.035)
    box(f"{asset_id}_base", rig, (0, 0, 0.08), (1.2, 1.2, 0.16), m["metalDark"], bevel=0.035)
    for sx in (-1, 1):
        for sy in (-1, 1):
            box(f"{asset_id}_corner_{sx}_{sy}", rig, (sx * 0.53, sy * 0.53, 0.62), (0.14, 0.14, 1.02), m["armorLight"], bevel=0.025)
            cone(f"{asset_id}_spike_{sx}_{sy}", rig, (sx * 0.53, sy * 0.53, 1.34), 0.065, 0.24, m["bone"], vertices=8)
    box(f"{asset_id}_panel", rig, (0, -0.59, 0.64), (0.82, 0.08, 0.72), m["metal"], bevel=0.035)
    box(f"{asset_id}_glow", rig, (0, -0.64, 0.76), (0.4, 0.035, 0.09), m["glow"], bevel=0.012)
    box(f"{asset_id}_accent_a", rig, (0, -0.635, 0.48), (0.62, 0.035, 0.06), m["accent"], bevel=0.01)
    box(f"{asset_id}_accent_top", rig, (0, 0, 1.23), (0.7, 0.7, 0.04), m["accent"], bevel=0.01)
    torus(f"{asset_id}_handle", rig, (0, 0, 1.3), 0.24, 0.04, m["metal"], rot=(0, PI / 2, 0))
    export_asset(asset_id)


def env_brazier(asset_id: str) -> None:
    reset_scene()
    m = materials()
    rig = empty("rig")
    cyl(f"{asset_id}_foot", rig, (0, 0, 0.09), 0.36, 0.18, m["metalDark"], radius2=0.3, vertices=10)
    cyl(f"{asset_id}_stem", rig, (0, 0, 0.42), 0.17, 0.56, m["armor"], radius2=0.13, vertices=10)
    for sign in (-1, 1):
        box(f"{asset_id}_leg_{sign}", rig, (sign * 0.26, 0, 0.3), (0.1, 0.2, 0.5), m["metal"], rot=(0, 0, sign * 0.35), bevel=0.025)
    torus(f"{asset_id}_bowl_rim", rig, (0, 0, 0.86), 0.44, 0.07, m["accent"], major_segments=20)
    cyl(f"{asset_id}_bowl", rig, (0, 0, 0.74), 0.2, 0.28, m["armor"], radius2=0.42, vertices=16)
    cyl(f"{asset_id}_coal", rig, (0, 0, 0.92), 0.35, 0.09, m["dark"], vertices=14)
    sphere(f"{asset_id}_flame_core", rig, (0, 0, 1.13), (0.16, 0.16, 0.28), m["glow"], segments=12, rings=8)
    for i, (x, y) in enumerate(((-0.16, 0.06), (0.15, 0.1), (0.02, -0.16))):
        cone(f"{asset_id}_flame_{i}", rig, (x, y, 1.16), 0.085, 0.38 - i * 0.04, m["glow"], rot=(y * 1.2, -x * 1.5, 0), vertices=8)
    for sign in (-1, 1):
        cone(f"{asset_id}_horn_{sign}", rig, (sign * 0.42, 0, 0.98), 0.07, 0.32, m["bone"], rot=(0, 0, sign * -0.55))
    export_asset(asset_id)


# ---------------------------------------------------------------------------
# Clean sci-fi "UAC tech" environment props
# ---------------------------------------------------------------------------


def env_tech_pillar(asset_id: str) -> None:
    reset_scene()
    m = tech_materials()
    rig = empty("rig")
    box(f"{asset_id}_base", rig, (0, 0, 0.14), (1.15, 1.15, 0.28), m["metalDark"], bevel=0.03)
    box(f"{asset_id}_shaft", rig, (0, 0, 1.6), (0.62, 0.62, 2.4), m["armor"], bevel=0.04)
    for sign in (-1, 1):
        box(f"{asset_id}_strip_{sign}", rig, (sign * 0.34, -0.02, 1.6), (0.06, 0.08, 2.2), m["glow"], bevel=0.01)
    box(f"{asset_id}_capital", rig, (0, 0, 2.92), (1.05, 1.05, 0.22), m["metalDark"], bevel=0.03)
    torus(f"{asset_id}_holo_ring", rig, (0, 0, 3.2), 0.7, 0.05, m["glow"], rot=(PI / 2, 0, 0), major_segments=24)
    sphere(f"{asset_id}_orb", rig, (0, 0, 3.2), (0.22, 0.22, 0.24), m["accent"], segments=16, rings=10)
    export_asset(asset_id)


def env_tech_barrier(asset_id: str) -> None:
    reset_scene()
    m = tech_materials()
    rig = empty("rig")
    for sign in (-1, 1):
        box(f"{asset_id}_foot_{sign}", rig, (sign * 1.05, 0, 0.1), (0.4, 1.1, 0.2), m["metalDark"], bevel=0.03)
        box(f"{asset_id}_post_{sign}", rig, (sign * 0.95, 0.08, 0.7), (0.22, 0.32, 1.05), m["armor"], rot=(rad(-8), 0, 0), bevel=0.03)
        sphere(f"{asset_id}_cap_{sign}", rig, (sign * 0.95, 0.14, 1.24), (0.18, 0.18, 0.18), m["accent"], segments=12, rings=8)
    box(f"{asset_id}_plate", rig, (0, -0.2, 0.72), (2.45, 0.14, 0.78), m["armorLight"], rot=(rad(-10), 0, 0), bevel=0.04)
    box(f"{asset_id}_glow_strip", rig, (0, -0.3, 0.84), (1.7, 0.045, 0.08), m["glow"], bevel=0.012)
    box(f"{asset_id}_glow_strip_low", rig, (0, -0.27, 0.52), (1.2, 0.045, 0.05), m["glow"], bevel=0.01)
    box(f"{asset_id}_top_rail", rig, (0, 0.0, 1.05), (1.95, 0.4, 0.12), m["metalDark"], bevel=0.025)
    for x in (-0.66, 0, 0.66):
        box(f"{asset_id}_chevron_{x}", rig, (x, -0.29, 0.72), (0.3, 0.04, 0.1), m["accent"], rot=(0, rad(26), 0), bevel=0.012)
    export_asset(asset_id)


def env_tech_cover(asset_id: str) -> None:
    reset_scene()
    m = tech_materials()
    rig = empty("rig")
    box(f"{asset_id}_base", rig, (0, 0, 0.12), (2.6, 0.9, 0.24), m["metalDark"], bevel=0.035)
    box(f"{asset_id}_shield", rig, (0, -0.1, 0.7), (2.1, 0.22, 1.02), m["armor"], rot=(rad(-13), 0, 0), bevel=0.04)
    box(f"{asset_id}_face", rig, (0, -0.26, 0.74), (1.8, 0.08, 0.66), m["armorLight"], rot=(rad(-13), 0, 0), bevel=0.03)
    box(f"{asset_id}_glow", rig, (0, -0.32, 0.88), (1.3, 0.04, 0.08), m["glow"], rot=(rad(-13), 0, 0), bevel=0.012)
    box(f"{asset_id}_accent_band", rig, (0, -0.33, 0.58), (1.5, 0.04, 0.06), m["accent"], rot=(rad(-13), 0, 0), bevel=0.01)
    for sign in (-1, 1):
        box(f"{asset_id}_brace_{sign}", rig, (sign * 0.98, 0.26, 0.44), (0.18, 0.5, 0.7), m["metal"], rot=(rad(24), 0, 0), bevel=0.03)
        box(f"{asset_id}_wing_{sign}", rig, (sign * 1.14, -0.05, 0.68), (0.2, 0.46, 0.78), m["metalDark"], rot=(rad(-10), 0, sign * 0.12), bevel=0.03)
    export_asset(asset_id)


def env_tech_crate(asset_id: str) -> None:
    reset_scene()
    m = tech_materials()
    rig = empty("rig")
    box(f"{asset_id}_body", rig, (0, 0, 0.62), (1.1, 1.1, 1.12), m["armor"], bevel=0.05)
    box(f"{asset_id}_lid", rig, (0, 0, 1.17), (1.18, 1.18, 0.12), m["armorLight"], bevel=0.03)
    box(f"{asset_id}_base", rig, (0, 0, 0.07), (1.16, 1.16, 0.14), m["metalDark"], bevel=0.03)
    for sx in (-1, 1):
        for sy in (-1, 1):
            box(f"{asset_id}_corner_{sx}_{sy}", rig, (sx * 0.5, sy * 0.5, 0.62), (0.12, 0.12, 1.0), m["metal"], bevel=0.02)
    box(f"{asset_id}_panel", rig, (0, -0.57, 0.64), (0.78, 0.07, 0.7), m["metalDark"], bevel=0.03)
    box(f"{asset_id}_glow", rig, (0, -0.62, 0.76), (0.38, 0.035, 0.08), m["glow"], bevel=0.01)
    box(f"{asset_id}_accent", rig, (0, 0, 1.22), (0.66, 0.66, 0.04), m["accent"], bevel=0.008)
    torus(f"{asset_id}_handle", rig, (0, 0, 1.28), 0.22, 0.035, m["metal"], rot=(0, PI / 2, 0))
    export_asset(asset_id)


def env_tech_console(asset_id: str) -> None:
    reset_scene()
    m = tech_materials()
    rig = empty("rig")
    box(f"{asset_id}_step_low", rig, (0, 0, 0.1), (2.1, 2.1, 0.2), m["metalDark"], bevel=0.035)
    box(f"{asset_id}_step_mid", rig, (0, 0, 0.32), (1.7, 1.7, 0.24), m["armor"], bevel=0.035)
    box(f"{asset_id}_deck", rig, (0, 0, 0.6), (1.5, 1.5, 0.3), m["armorLight"], rot=(rad(8), 0, 0), bevel=0.04)
    box(f"{asset_id}_screen", rig, (0, 0.12, 0.86), (1.1, 0.05, 0.62), m["glow"], rot=(rad(-14), 0, 0), bevel=0.012)
    box(f"{asset_id}_screen_bezel", rig, (0, 0.07, 0.84), (1.24, 0.04, 0.7), m["metalDark"], rot=(rad(-14), 0, 0), bevel=0.01)
    for sign in (-1, 1):
        box(f"{asset_id}_panel_{sign}", rig, (sign * 0.55, 0.12, 0.62), (0.5, 0.05, 0.42), m["accent"], rot=(rad(8), 0, sign * 0.12), bevel=0.012)
    for sign in (-1, 1):
        box(f"{asset_id}_post_{sign}", rig, (sign * 0.68, 0.02, 0.05), (0.14, 0.5, 0.14), m["metal"], bevel=0.02)
        sphere(f"{asset_id}_post_orb_{sign}", rig, (sign * 0.68, 0.3, 0.05), (0.1, 0.1, 0.1), m["glow"], segments=10, rings=6)
    export_asset(asset_id)


def env_tech_hologram(asset_id: str) -> None:
    reset_scene()
    m = tech_materials()
    rig = empty("rig")
    cyl(f"{asset_id}_foot", rig, (0, 0, 0.08), 0.4, 0.16, m["metalDark"], radius2=0.34, vertices=12)
    cyl(f"{asset_id}_stem", rig, (0, 0, 0.4), 0.16, 0.5, m["armor"], radius2=0.12, vertices=12)
    torus(f"{asset_id}_rim", rig, (0, 0, 0.76), 0.4, 0.06, m["accent"], major_segments=20)
    cyl(f"{asset_id}_emitter", rig, (0, 0, 0.8), 0.18, 0.12, m["metalDark"], radius2=0.26, vertices=16)
    for i, (x, y) in enumerate(((-0.14, 0.05), (0.14, 0.08), (0.0, -0.13))):
        cone(f"{asset_id}_beam_{i}", rig, (x, y, 1.1), 0.1, 0.5 - i * 0.05, m["glow"], rot=(y * 0.8, -x * 1.2, 0), vertices=8)
    export_asset(asset_id)


# ---------------------------------------------------------------------------
# Export + validation
# ---------------------------------------------------------------------------


def export_asset(asset_id: str) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    path = OUT_DIR / f"{asset_id}.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        export_format="GLB",
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_merge_animation="NLA_TRACK",
        export_nla_strips=True,
        export_anim_slide_to_zero=True,
        export_yup=True,
        export_apply=False,
        export_materials="EXPORT",
        export_skins=False,
        export_cameras=False,
        export_lights=False,
    )
    summary = inspect_glb(path)
    print(f"[asset] {asset_id}: {path.stat().st_size // 1024} KiB, "
          f"nodes={summary['nodes']}, meshes={summary['meshes']}, "
          f"materials={summary['materials']}, animations={summary['animations']}")


def inspect_glb(path: Path) -> dict:
    data = path.read_bytes()
    magic, version, _length = struct.unpack("<4sII", data[:12])
    if magic != b"glTF" or version != 2:
        raise RuntimeError(f"{path.name}: not a glTF 2.0 binary")
    offset = 12
    chunk_len, chunk_type = struct.unpack("<II", data[offset : offset + 8])
    if chunk_type != 0x4E4F534A:
        raise RuntimeError(f"{path.name}: missing JSON chunk")
    document = json.loads(data[offset + 8 : offset + 8 + chunk_len])
    return {
        "nodes": [node.get("name") for node in document.get("nodes", [])],
        "meshes": len(document.get("meshes", [])),
        "materials": [material.get("name") for material in document.get("materials", [])],
        "animations": [animation.get("name") for animation in document.get("animations", [])],
    }


def main() -> None:
    build_humanoid("hero_praetor", "hero")
    build_humanoid("mob_imp_reaper", "imp")
    build_humanoid("mob_hellknight_dread", "hellKnight")
    build_cacodemon("mob_cacodemon_orb")
    env_pillar("env_pillar")
    env_barrier("env_barrier")
    env_cover("env_cover")
    env_altar("env_altar")
    env_crate("env_crate")
    env_brazier("env_brazier")
    build_tech_humanoid("hero_uac", "hero")
    build_tech_humanoid("mob_imp_uac", "imp")
    build_tech_humanoid("mob_hellknight_uac", "hellKnight")
    build_tech_cacodemon("mob_cacodemon_uac")
    env_tech_pillar("env_tech_pillar")
    env_tech_barrier("env_tech_barrier")
    env_tech_cover("env_tech_cover")
    env_tech_crate("env_tech_crate")
    env_tech_console("env_tech_console")
    env_tech_hologram("env_tech_hologram")
    print("[assets] done")


if __name__ == "__main__":
    main()
