import { BufferAttribute, BufferGeometry, Color, IcosahedronGeometry, Vector3 } from 'three';
import { BALLOON, COTTAGE, FOLD, MESA, R2, SPAWN2, STONE_RING, WINDMILL, dir, ribbonDistance } from './data';

/** Tuft Planet terrain: soft rolling meadows, a fold hill, a windmill knoll,
 * a flat-topped mesa with cliff walls and a shallow stone-ring hollow. Pure
 * functions of the unit direction so world building, sheep and tests agree. */

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const arcTo = (n: Vector3, c: Vector3) => Math.acos(Math.max(-1, Math.min(1, n.dot(c)))) * R2;

const WAVES = Array.from({ length: 9 }, (_, i) => {
  // deterministic directions spread over the sphere (golden spiral)
  const y = 1 - (i + 0.5) / 9 * 2, r = Math.sqrt(1 - y * y), phi = i * 2.399963;
  return { d: new Vector3(Math.cos(phi) * r, y, Math.sin(phi) * r), k: 2.2 + (i % 4) * 1.15, a: 0.075 - i * 0.0045, p: i * 1.7 };
});

const MESA_C = dir(MESA.lat, MESA.lon);
const FOLD_C = dir(FOLD.lat, FOLD.lon);
const MILL_C = dir(WINDMILL.lat, WINDMILL.lon);
const SPAWN_C = dir(SPAWN2.lat, SPAWN2.lon);
const BALLOON_C = dir(BALLOON.lat, BALLOON.lon);
const COTTAGE_C = dir(COTTAGE.lat, COTTAGE.lon);
const RING_C = dir(STONE_RING.lat, STONE_RING.lon);
const HILLS = [
  { c: dir(-40, 150), h: 1.15, r: 3.2 },
  { c: dir(22, -150), h: 0.85, r: 2.6 },
  { c: dir(-8, -40), h: 0.6, r: 2.2 },
  { c: dir(70, 30), h: 0.55, r: 2.4 },
  { c: dir(-70, 120), h: 0.7, r: 2.6 },
];

/** 0 inside flat authored areas, 1 in open country (scales the rolling noise). */
function calm(n: Vector3): number {
  let k = 1;
  k *= smoothstep(1.6, 3.6, arcTo(n, SPAWN_C));
  k *= smoothstep(1.4, 3.0, arcTo(n, BALLOON_C));
  k *= smoothstep(2.6, 4.2, arcTo(n, FOLD_C));
  k *= smoothstep(1.6, 3.2, arcTo(n, MILL_C));
  k *= smoothstep(1.4, 2.8, arcTo(n, COTTAGE_C));
  k *= smoothstep(MESA.wall, MESA.wall + 1.8, arcTo(n, MESA_C)) * 0.8 + 0.2 * smoothstep(MESA.top - 0.2, MESA.top, arcTo(n, MESA_C));
  k *= smoothstep(1.2, 2.8, arcTo(n, RING_C));
  k *= 0.35 + 0.65 * smoothstep(0.4, 1.8, ribbonDistance(n));
  return k;
}

export function rolling(n: Vector3): number {
  let h = 0;
  for (const w of WAVES) h += Math.sin(n.dot(w.d) * w.k * R2 * 0.32 + w.p) * w.a;
  return h;
}

/** Ground radius along unit direction `n` (terrain only, no props). */
export function terrainRadius(n: Vector3): number {
  let h = R2 + rolling(n) * calm(n);
  const mesa = arcTo(n, MESA_C);
  h += MESA.height * (1 - smoothstep(MESA.top, MESA.wall, mesa));
  const fold = arcTo(n, FOLD_C);
  h += 0.55 * Math.exp(-(fold * fold) / (2 * 3.2 * 3.2));
  const mill = arcTo(n, MILL_C);
  h += 0.4 * Math.exp(-(mill * mill) / (2 * 2.2 * 2.2));
  const ring = arcTo(n, RING_C);
  h -= 0.16 * Math.exp(-(ring * ring) / (2 * 1.5 * 1.5));
  for (const hill of HILLS) {
    const d = arcTo(n, hill.c);
    h += hill.h * Math.exp(-(d * d) / (2 * hill.r * hill.r));
  }
  return h;
}

export function groundAt(n: Vector3): Vector3 {
  const u = n.clone().normalize();
  return u.multiplyScalar(terrainRadius(u));
}

const C = {
  grass: new Color('#9bd07a'), grassLight: new Color('#b6dd8b'), meadow: new Color('#cde6a0'),
  clover: new Color('#8cc77c'), straw: new Color('#ecd79a'), rock: new Color('#b7aecb'), rockDark: new Color('#9d93b4'),
  sand: new Color('#efdcae'), moss: new Color('#a9cf87'),
};

/** Flat-shaded, vertex-colored terrain shell plus an indexed copy for collision. */
export function buildTerrain(detail = 56): { geometry: BufferGeometry; collider: BufferGeometry } {
  const base = new IcosahedronGeometry(1, detail);
  const position = base.getAttribute('position') as BufferAttribute;
  const v = new Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).normalize();
    v.multiplyScalar(terrainRadius(v));
    position.setXYZ(i, v.x, v.y, v.z);
  }
  base.deleteAttribute('uv');
  base.computeVertexNormals();
  const geometry = base.index ? base.toNonIndexed() : base;
  geometry.computeVertexNormals();
  const pos = geometry.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), centre = new Vector3(), normal = new Vector3();
  const color = new Color();
  for (let f = 0; f < pos.count; f += 3) {
    a.fromBufferAttribute(pos, f); b.fromBufferAttribute(pos, f + 1); c.fromBufferAttribute(pos, f + 2);
    centre.copy(a).add(b).add(c).multiplyScalar(1 / 3);
    const up = centre.clone().normalize();
    normal.copy(b).sub(a).cross(c.clone().sub(a)).normalize();
    const slope = normal.dot(up);
    const patch = Math.sin(up.x * 23.1 + up.y * 7.3) * Math.sin(up.z * 19.7 - up.y * 11.9) + 0.35 * Math.sin(up.x * 61 + up.z * 47);
    color.copy(C.grass);
    if (patch > 0.45) color.lerp(C.grassLight, 0.8);
    else if (patch < -0.6) color.lerp(C.clover, 0.7);
    if (patch > 0.95) color.lerp(C.meadow, 0.6);
    const fold = arcTo(up, FOLD_C);
    if (fold < FOLD.radius + 0.1) color.copy(C.straw).lerp(C.meadow, 0.15 * (patch + 1));
    const ring = arcTo(up, RING_C);
    if (ring < STONE_RING.radius + 0.6) color.lerp(C.moss, 0.6);
    const mesa = arcTo(up, MESA_C);
    if (slope < 0.78) {
      const band = Math.floor((centre.length() - R2) * 6);
      color.copy(band % 2 ? C.rock : C.rockDark);
    } else if (mesa < MESA.top + 0.05) color.lerp(C.meadow, 0.3);
    if (arcTo(up, SPAWN_C) < 1.4 || arcTo(up, BALLOON_C) < 1.2) color.lerp(C.sand, 0.35);
    // tiny per-face value jitter keeps the facets readable
    const jitter = 1 + (((f * 2654435761) >>> 0) % 1000 / 1000 - 0.5) * 0.05;
    for (let k = 0; k < 3; k++) {
      colors[(f + k) * 3] = color.r * jitter; colors[(f + k) * 3 + 1] = color.g * jitter; colors[(f + k) * 3 + 2] = color.b * jitter;
    }
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  return { geometry, collider: geometry };
}
