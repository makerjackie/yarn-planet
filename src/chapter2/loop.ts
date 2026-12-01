import { Vector3 } from 'three';

/** Pure lasso geometry (unit tested). A lasso spans a few tens of degrees of
 * the planet at most, so it is analysed in the gnomonic projection onto the
 * tangent plane at the stake: great-circle arcs map to straight lines there,
 * so crossings and "inside" tests are exact for the laid chords. */

/** `scale` turns projected coordinates into surface units near the stake (the planet radius). */
export interface TangentPlane { normal: Vector3; e1: Vector3; e2: Vector3; scale: number }

export function tangentPlane(normal: Vector3, scale = 10): TangentPlane {
  const n = normal.clone().normalize();
  const reference = Math.abs(n.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  const e1 = reference.clone().addScaledVector(n, -reference.dot(n)).normalize();
  const e2 = new Vector3().crossVectors(n, e1).normalize();
  return { normal: n, e1, e2, scale };
}

/** Gnomonic projection of a world point (any radius) into plane coordinates. */
export function project(plane: TangentPlane, x: number, y: number, z: number, out: [number, number] = [0, 0]): [number, number] {
  const d = x * plane.normal.x + y * plane.normal.y + z * plane.normal.z;
  const k = plane.scale / Math.max(1e-4, d);
  out[0] = (x * plane.e1.x + y * plane.e1.y + z * plane.e1.z) * k;
  out[1] = (x * plane.e2.x + y * plane.e2.y + z * plane.e2.z) * k;
  return out;
}

/** Proper intersection of segments ab and cd (2D). Returns [t on ab, u on cd] or null. */
export function segmentHit(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): [number, number] | null {
  const rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy;
  const denominator = rx * sy - ry * sx;
  if (Math.abs(denominator) < 1e-12) return null;
  const qx = cx - ax, qy = cy - ay;
  const t = (qx * sy - qy * sx) / denominator;
  const u = (qx * ry - qy * rx) / denominator;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return [t, u];
}

/** Even-odd test of a point against a closed polygon of flat xy pairs. */
export function pointInPolygon(px: number, py: number, polygon: ArrayLike<number>): boolean {
  let inside = false;
  const count = polygon.length / 2;
  for (let i = 0, j = count - 1; i < count; j = i++) {
    const xi = polygon[i * 2], yi = polygon[i * 2 + 1], xj = polygon[j * 2], yj = polygon[j * 2 + 1];
    if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi + 1e-30) + xi) inside = !inside;
  }
  return inside;
}

export function polygonArea(polygon: ArrayLike<number>): number {
  let area = 0;
  const count = polygon.length / 2;
  for (let i = 0, j = count - 1; i < count; j = i++) area += polygon[j * 2] * polygon[i * 2 + 1] - polygon[i * 2] * polygon[j * 2 + 1];
  return Math.abs(area) / 2;
}

export type Closure =
  | { kind: 'cross'; segment: number; other: number; t: number; u: number }
  | { kind: 'start' };

/** Segments closer than this many indices to the newest one are never tested
 * against it (neighbours always touch). */
export const NEIGHBOUR_SKIP = 3;

/**
 * Check whether the newest segment (count-2 → count-1) of a 2D path closes a
 * loop: either it crosses an earlier segment, or it ends back near the start.
 * `planar` holds xy pairs; `length` is the path length so far.
 */
export function findClosure(planar: ArrayLike<number>, count: number, length: number, startTolerance = 0.55, minLength = 3.2): Closure | null {
  if (count < 2) return null;
  const i = count - 2;
  const ax = planar[i * 2], ay = planar[i * 2 + 1], bx = planar[i * 2 + 2], by = planar[i * 2 + 3];
  for (let k = 0; k < i - NEIGHBOUR_SKIP + 1; k++) {
    const hit = segmentHit(ax, ay, bx, by, planar[k * 2], planar[k * 2 + 1], planar[k * 2 + 2], planar[k * 2 + 3]);
    if (hit) return { kind: 'cross', segment: i, other: k, t: hit[0], u: hit[1] };
  }
  if (length >= minLength && Math.hypot(bx - planar[0], by - planar[1]) < startTolerance) return { kind: 'start' };
  return null;
}

/** Flat xy pairs of the closed loop described by a closure. */
export function loopPolygon(planar: ArrayLike<number>, count: number, closure: Closure): number[] {
  if (closure.kind === 'start') return Array.from({ length: count * 2 }, (_, i) => planar[i]);
  const { segment, other, u } = closure;
  const x = planar[other * 2] + (planar[other * 2 + 2] - planar[other * 2]) * u;
  const y = planar[other * 2 + 1] + (planar[other * 2 + 3] - planar[other * 2 + 1]) * u;
  const out = [x, y];
  for (let k = other + 1; k <= segment; k++) out.push(planar[k * 2], planar[k * 2 + 1]);
  return out;
}

/** World points (flat xyz) of the closed loop, starting and ending at the crossing. */
export function loopPoints(points: ArrayLike<number>, count: number, closure: Closure): number[] {
  if (closure.kind === 'start') {
    const out = Array.from({ length: count * 3 }, (_, i) => points[i]);
    out.push(points[0], points[1], points[2]);
    return out;
  }
  const { segment, other, u } = closure;
  const o = other * 3;
  const x = [0, 1, 2].map(k => points[o + k] + (points[o + 3 + k] - points[o + k]) * u);
  const out = [...x];
  for (let k = other + 1; k <= segment; k++) out.push(points[k * 3], points[k * 3 + 1], points[k * 3 + 2]);
  out.push(...x);
  return out;
}

/** Does the 2D step pq cross any segment of the path (plus an optional live tail)? */
export function crossesPath(planar: ArrayLike<number>, count: number, px: number, py: number, qx: number, qy: number): boolean {
  for (let k = 0; k + 1 < count; k++) {
    if (segmentHit(px, py, qx, qy, planar[k * 2], planar[k * 2 + 1], planar[k * 2 + 2], planar[k * 2 + 3])) return true;
  }
  return false;
}

/** Centroid (unit direction) and enclosing radius (surface units) of a closed loop of xyz points. */
export function loopCircle(points: ArrayLike<number>, radius: number): { center: Vector3; radius: number } {
  const center = new Vector3();
  const count = points.length / 3;
  for (let i = 0; i < count; i++) center.x += points[i * 3], center.y += points[i * 3 + 1], center.z += points[i * 3 + 2];
  center.normalize();
  let far = 0;
  const p = new Vector3();
  for (let i = 0; i < count; i++) {
    p.set(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]).normalize();
    far = Math.max(far, Math.acos(Math.max(-1, Math.min(1, p.dot(center)))) * radius);
  }
  return { center, radius: far };
}
