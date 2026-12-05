/**
 * Builds the 3D gear geometry from the 2D involute outline (math layer):
 * - rim: the toothed ring, twisted along its width for helical teeth, with
 *   chamfered tooth ends;
 * - body: recessed web + hub for large gears (small pinions are solid, as if
 *   cut on the shaft, like real first-gear pinions).
 * Every rim slice at axial position z is the outline rotated by
 * twistPerLength·z, which is the definition the meshing math relies on.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { type GearSpec, helixTwistPerLength, rootRadius } from '../gears/gearMath';
import { chamferOutline, gearOutline, type Vec2 } from '../gears/involute';

export interface GearGeometryOptions {
  faceWidth: number;
  /** Helix angle in radians (0 = spur). */
  helixAngle: number;
  /** Helix hand: meshing gears use opposite hands. */
  hand: 1 | -1;
  shaftRadius?: number;
  /** Tooth-end chamfer size (radial at the tip and axial). Default 0.4·m. */
  chamfer?: number;
}

export interface GearDims {
  shaftRadius: number;
  rimInnerRadius: number;
  hubRadius: number;
  hubLength: number;
  webThickness: number;
  hasWeb: boolean;
  twistPerLength: number;
  /** Rotation of the front face (z = +w/2) relative to the mid-plane. */
  frontAngle: number;
}

const SEG = 72; // segments for round features

/** Shaft sized like a gearbox shaft, but thin enough to leave a sound rim. */
export function defaultShaftRadius(g: GearSpec): number {
  const m = g.module;
  return Math.min(5 * m, Math.max(2.5 * m, rootRadius(g) - 1.5 * m));
}

export function gearDims(g: GearSpec, opts: GearGeometryOptions): GearDims {
  const m = g.module;
  const w = opts.faceWidth;
  const shaftRadius = opts.shaftRadius ?? defaultShaftRadius(g);
  const rimInner = rootRadius(g) - 2.2 * m; // rim thickness under the teeth
  const hubRadius = shaftRadius + 2.2 * m;
  const hasWeb = rimInner - hubRadius > 2.5 * m;
  const twistPerLength = helixTwistPerLength(g, opts.helixAngle, opts.hand);
  return {
    shaftRadius,
    rimInnerRadius: hasWeb ? rimInner : shaftRadius,
    hubRadius: hasWeb ? hubRadius : shaftRadius,
    hubLength: hasWeb ? w * 1.15 : w,
    webThickness: hasWeb ? 0.4 * w : w,
    hasWeb,
    twistPerLength,
    frontAngle: (twistPerLength * w) / 2,
  };
}

/**
 * Indices where the outline turns sharply (tooth corners). Walls are split
 * there so shading stays crisp at corners but smooth along involute flanks.
 */
export function cornerIndices(pts: Vec2[], minTurn = (20 * Math.PI) / 180): number[] {
  const n = pts.length;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[(i - 1 + n) % n], c = pts[i], q = pts[(i + 1) % n];
    let d = Math.atan2(q.y - c.y, q.x - c.x) - Math.atan2(c.y - p.y, c.x - p.x);
    d = Math.atan2(Math.sin(d), Math.cos(d));
    if (Math.abs(d) > minTurn) out.push(i);
  }
  return out;
}

interface Row {
  z: number;
  chamfered: boolean;
}

function buildRim(
  outline: Vec2[],
  chamfered: Vec2[],
  innerR: number,
  w: number,
  twist: number,
  chamfer: number,
  /** Bevel-gear taper: the profile shrinks by this fraction from −z to +z. */
  taper = 0,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const n = outline.length;
  const zf = w / 2;
  const c = Math.min(chamfer, w * 0.2);
  const push = (p: Vec2, z: number) => {
    const a = twist * z;
    const k = 1 - (taper * (z + zf)) / w;
    const ca = Math.cos(a) * k, sa = Math.sin(a) * k;
    pos.push(p.x * ca - p.y * sa, p.x * sa + p.y * ca, z);
  };

  // Axial rows: chamfer bevel bands at both ends + twisted main band
  // (one row per ~1.5° of twist so the helix looks smooth).
  const span = w - 2 * c;
  const midCount = Math.max(1, Math.ceil((Math.abs(twist) * span) / ((1.5 * Math.PI) / 180)));
  const main: Row[] = [];
  for (let i = 0; i <= midCount; i++) main.push({ z: -zf + c + (span * i) / midCount, chamfered: false });
  const bands: Row[][] =
    c > 0
      ? [[{ z: -zf, chamfered: true }, main[0]], main, [main[main.length - 1], { z: zf, chamfered: true }]]
      : [main];

  // Outer (toothed) wall, as strips between corners; each band has its own
  // vertices so the chamfer edges stay sharp.
  const corners = cornerIndices(outline);
  const strips: number[][] = [];
  if (corners.length === 0) {
    strips.push([...Array(n + 1).keys()].map((i) => i % n));
  } else {
    for (let k = 0; k < corners.length; k++) {
      const strip: number[] = [];
      const end = corners[(k + 1) % corners.length];
      let i = corners[k];
      strip.push(i);
      do {
        i = (i + 1) % n;
        strip.push(i);
      } while (i !== end);
      strips.push(strip);
    }
  }
  for (const band of bands) {
    for (const strip of strips) {
      const base = pos.length / 3;
      const L = strip.length;
      for (const row of band) for (const j of strip) push(row.chamfered ? chamfered[j] : outline[j], row.z);
      for (let r = 0; r + 1 < band.length; r++)
        for (let j = 0; j + 1 < L; j++) {
          const a = base + r * L + j;
          // CCW outline + rows going +z ⇒ outward-facing triangles.
          idx.push(a, a + 1, a + L + 1, a, a + L + 1, a + L);
        }
    }
  }

  // Inner wall (bore of the rim), facing the axis.
  {
    const base = pos.length / 3;
    for (const z of [-zf, zf])
      for (let i = 0; i <= SEG; i++) {
        const t = (i / SEG) * Math.PI * 2;
        push({ x: innerR * Math.cos(t), y: innerR * Math.sin(t) }, z);
      }
    const L = SEG + 1;
    for (let j = 0; j < SEG; j++) {
      const a = base + j;
      idx.push(a, a + L + 1, a + 1, a, a + L, a + L + 1);
    }
  }

  // End faces: chamfered outline with the bore as a hole.
  const hole: Vec2[] = [];
  for (let i = 0; i < SEG; i++) {
    const t = (-i / SEG) * Math.PI * 2;
    hole.push({ x: innerR * Math.cos(t), y: innerR * Math.sin(t) });
  }
  const ring = [...chamfered, ...hole];
  const tris = THREE.ShapeUtils.triangulateShape(
    chamfered.map((p) => new THREE.Vector2(p.x, p.y)),
    [hole.map((p) => new THREE.Vector2(p.x, p.y))],
  );
  for (const [z, facing] of [[zf, 1], [-zf, -1]] as const) {
    const base = pos.length / 3;
    for (const p of ring) push(p, z);
    for (const [i, j, k] of tris) {
      const A = ring[i], B = ring[j], C = ring[k];
      const area = (B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y);
      // CCW seen from +z faces +z; flip as needed for each face.
      if (area * facing > 0) idx.push(base + i, base + j, base + k);
      else idx.push(base + i, base + k, base + j);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function buildHubAndWeb(d: GearDims): THREE.BufferGeometry {
  const parts = [
    // Web: thinner than the rim, so the gear face is recessed.
    new THREE.RingGeometry(d.hubRadius, d.rimInnerRadius, SEG, 1).translate(0, 0, d.webThickness / 2),
    new THREE.RingGeometry(d.hubRadius, d.rimInnerRadius, SEG, 1).rotateY(Math.PI).translate(0, 0, -d.webThickness / 2),
    // Hub: slightly wider than the rim.
    new THREE.CylinderGeometry(d.hubRadius, d.hubRadius, d.hubLength, SEG, 1, true).rotateX(Math.PI / 2),
    new THREE.RingGeometry(d.shaftRadius, d.hubRadius, SEG, 1).translate(0, 0, d.hubLength / 2),
    new THREE.RingGeometry(d.shaftRadius, d.hubRadius, SEG, 1).rotateY(Math.PI).translate(0, 0, -d.hubLength / 2),
  ];
  for (const p of parts) p.deleteAttribute('uv');
  const merged = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  return merged;
}

export function buildGearGeometry(g: GearSpec, opts: GearGeometryOptions) {
  const dims = gearDims(g, opts);
  const chamfer = opts.chamfer ?? 0.4 * g.module;
  const outline = gearOutline(g, { flankSegments: 14, arcSegments: 5 });
  const rim = buildRim(
    outline,
    chamferOutline(g, outline, chamfer),
    dims.rimInnerRadius,
    opts.faceWidth,
    dims.twistPerLength,
    chamfer,
  );
  const body = dims.hasWeb ? buildHubAndWeb(dims) : null;
  return { rim, body, dims };
}

/**
 * Simplified straight bevel gear (differential spider/side gears): the
 * involute profile tapered toward the cone apex at local +z.
 */
export function buildBevelGeometry(g: GearSpec, width: number, taper: number, boreRadius: number) {
  const outline = gearOutline(g, { flankSegments: 8, arcSegments: 3 });
  return buildRim(outline, outline, boreRadius, width, 0, 0, taper);
}
