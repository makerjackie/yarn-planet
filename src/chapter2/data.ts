import { Vector3 } from 'three';
import { dir } from '../chapter/data';

/** Chapter two: Tuft Planet (绒绒星). Canonical ids and layout. A smaller,
 * all-land planet with no sea: pastel meadows, a sheep fold on a hill, a
 * windmill that spins wool into clouds, a flat-topped mesa, a stone ring and
 * a bush grove. Coordinates use the same `dir(lat, lon)` convention as
 * chapter one; distances are world units along the surface. */

export const R2 = 10;
/** Lasso yarn on the spool, in world units of laid path. */
export const LASSO_CAPACITY = 30;
export const LASSO_COLOR = '#ff8fb1';
export const RIBBON_COLOR = '#ffcf4a';

export { dir };

/** Unit direction at `distance` world units from `center` toward compass `bearing` (deg, 0 = north). */
export function offset(center: Vector3, bearingDeg: number, distance: number): Vector3 {
  const n = center.clone().normalize();
  const pole = new Vector3(0, 1, 0);
  let north = pole.clone().addScaledVector(n, -pole.dot(n));
  if (north.lengthSq() < 1e-8) north = new Vector3(0, 0, -1).addScaledVector(n, n.z);
  north.normalize();
  const east = new Vector3().crossVectors(north, n).normalize();
  const b = bearingDeg * Math.PI / 180;
  const tangent = north.multiplyScalar(Math.cos(b)).addScaledVector(east, Math.sin(b)).normalize();
  const angle = distance / R2;
  return n.multiplyScalar(Math.cos(angle)).addScaledVector(tangent, Math.sin(angle)).normalize();
}

/** Surface distance between two directions (world units on R2). */
export function arc(a: Vector3, b: Vector3): number {
  return Math.acos(Math.max(-1, Math.min(1, a.clone().normalize().dot(b.clone().normalize())))) * R2;
}

export type SheepId =
  | 'marshmallow' | 'pudding' | 'misty' | 'dash' | 'hopper' | 'bean'
  | 'puff' | 'fluff' | 'tuft' | 'shy' | 'dumpling' | 'pebble';

/** How a sheep behaves until it is lassoed. */
export type SheepKind = 'dozy' | 'mesa' | 'skittish' | 'bouncy' | 'flock' | 'hidden' | 'rock';

export interface SheepDef {
  id: SheepId;
  kind: SheepKind;
  lat: number;
  lon: number;
  wool: string;
  face?: string;
  scale?: number;
  /** Wander/hop radius around home (world units). */
  roam: number;
}

export const SHEEP: readonly SheepDef[] = [
  { id: 'marshmallow', kind: 'dozy', lat: -1, lon: 29, wool: '#f7b6c8', roam: 0 },
  { id: 'pudding', kind: 'mesa', lat: -18, lon: 118, wool: '#ffe39a', roam: 0.6 },
  { id: 'misty', kind: 'skittish', lat: 10, lon: -108, wool: '#cdb8f0', roam: 3.2 },
  { id: 'dash', kind: 'skittish', lat: -46, lon: 66, wool: '#ffb59a', roam: 3.2 },
  { id: 'hopper', kind: 'bouncy', lat: -60, lon: -128, wool: '#bfe6d0', roam: 2.4 },
  { id: 'bean', kind: 'bouncy', lat: 4, lon: 160, wool: '#f9cf9c', roam: 2.4 },
  { id: 'puff', kind: 'flock', lat: 72, lon: 150, wool: '#a9d8f5', roam: 2.6 },
  { id: 'fluff', kind: 'flock', lat: 72, lon: 150, wool: '#fbf6ea', face: '#f2c9b4', roam: 2.6 },
  { id: 'tuft', kind: 'flock', lat: 72, lon: 150, wool: '#f9c4dc', roam: 2.6 },
  { id: 'shy', kind: 'hidden', lat: -34, lon: -30, wool: '#c6e3a6', roam: 0 },
  { id: 'dumpling', kind: 'hidden', lat: -44, lon: -6, wool: '#fff1cf', face: '#e9b48f', roam: 0 },
  { id: 'pebble', kind: 'rock', lat: 42, lon: -62, wool: '#b9b4c9', roam: 0, scale: 0.92 },
];
export const SHEEP_IDS = SHEEP.map(sheep => sheep.id);
export const sheepById = (id: SheepId): SheepDef => SHEEP.find(sheep => sheep.id === id)!;

export type Npc2Id = 'mira' | 'nell' | 'fennel' | 'button';

export interface Npc2Def { id: Npc2Id; lat: number; lon: number; faceLat: number; faceLon: number }
export const NPCS2: readonly Npc2Def[] = [
  { id: 'mira', lat: 9.2, lon: 4.2, faceLat: 4, faceLon: 0 },
  { id: 'nell', lat: 29.5, lon: 41, faceLat: 22, faceLon: 38 },
  { id: 'fennel', lat: 44.6, lon: 84, faceLat: 40, faceLon: 80 },
  { id: 'button', lat: 13.6, lon: -8.6, faceLat: 6, faceLon: -2 },
];

/** Player arrival beside the balloon, facing Mira. */
export const SPAWN2 = { lat: 4.6, lon: 0.6, faceLat: 9.2, faceLon: 4.2 };
export const BALLOON = { lat: 14, lon: -4 };
export const FOLD = { lat: 37, lon: 46, radius: 2.15 };
export const COTTAGE = { lat: 45.5, lon: 26 };
export const WINDMILL = { lat: 47.5, lon: 76 };
/** Golden ribbon spindle beside the windmill: start and finish of the finale walk. */
export const SPINDLE = { lat: 48, lon: 100 };
export const MESA = { lat: -18, lon: 118, top: 2.05, wall: 2.45, height: 2.15 };
export const MUSHROOMS: readonly { lat: number; lon: number; power: number; size: number }[] = [
  // the two at the foot of the mesa throw you onto its flat top
  { lat: -0.53, lon: 113.4, power: 21, size: 1 },
  { lat: -32.36, lon: 105.86, power: 21, size: 1 },
  // playful extras around the planet
  { lat: 20, lon: -30, power: 14, size: 0.8 },
  { lat: 30, lon: -150, power: 14, size: 0.8 },
  { lat: -64, lon: 20, power: 14, size: 0.8 },
];
export const STONE_RING = { lat: 42, lon: -62, radius: 1.45, stones: 7 };
export const BUSHES: readonly { lat: number; lon: number }[] = [{ lat: -34, lon: -30 }, { lat: -44, lon: -6 }];

/** The finale ribbon follows one great circle through the spindle. */
export const RIBBON_POLE = (() => {
  const a = dir(SPINDLE.lat, SPINDLE.lon);
  return new Vector3().crossVectors(a, offset(a, 15, 1)).normalize();
})();
/** Point at angle t (radians) along the ribbon circle, t = 0 at the spindle. */
export function ribbonPoint(t: number): Vector3 {
  const a = dir(SPINDLE.lat, SPINDLE.lon);
  const b = new Vector3().crossVectors(RIBBON_POLE, a).normalize();
  return a.multiplyScalar(Math.cos(t)).addScaledVector(b, Math.sin(t)).normalize();
}
/** Surface distance from a direction to the ribbon circle. */
export function ribbonDistance(n: Vector3): number {
  return Math.asin(Math.min(1, Math.abs(n.clone().normalize().dot(RIBBON_POLE)))) * R2;
}
export const GATE_ANGLES = [72, 144, 216, 288].map(deg => deg * Math.PI / 180);

/** Revival waves: color blooms around the balloon at arrival and the fold as sheep return. */
export const LANDING_GLOW = 5;
