import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Group, LatheGeometry, Matrix4, Mesh, MeshBasicMaterial, Ray, Vector2, Vector3,
} from 'three';
import { acceleratedRaycast, computeBoundsTree, type MeshBVH } from 'three-mesh-bvh';
import { sphereTangent } from '../sphere';
import { createWorldMaterials, type WorldMaterials } from '../world/materials';
import { Collector, CollectorSink, ColliderSink, ColliderStore, Layer, mulberry32, type ColorLike } from '../world/kit';
import { Kit } from '../world/context';
import { makeFrame, type Frame } from '../world/frame';
import { bush, flowerPatch, grassTuft, mushroom as tinyMushroom, poplar, rock, roundTree, pineTree, stump } from '../world/foliage';
import { house } from '../world/buildings';
import { C } from '../world/palette';
import {
  BALLOON, BUSHES, COTTAGE, FOLD, GATE_ANGLES, MESA, MUSHROOMS, NPCS2, R2, RIBBON_COLOR, RIBBON_POLE, SHEEP, SPAWN2, SPINDLE,
  STONE_RING, WINDMILL, arc, dir, offset, ribbonDistance, ribbonPoint, type Npc2Id, type SheepId,
} from './data';
import { buildTerrain, terrainRadius } from './terrain';

/** Tuft Planet: everything visible is built from code primitives into a few
 * merged collectors per zone (like chapter one), plus a handful of animated
 * parts (windmill sails, spinning wheel, balloon, mushrooms, gates, bow). */

export const GLOW2 = { spindle: 1, gate0: 2, windows: 6, lanterns: 7, burner: 8, fold: 9 } as const;

export interface Anchor { position: Vector3; normal: Vector3; forward: Vector3 }
export interface Bouncer { top: Vector3; normal: Vector3; radius: number; power: number; squash(): void }

export interface World2 {
  group: Group;
  radius: number;
  groundMeshes: Mesh[];
  obstacleMeshes: Mesh[];
  colliderMeshes: Mesh[];
  spawnNormal: Vector3;
  anchors: {
    spawn: Anchor;
    npcs: Record<Npc2Id, Anchor>;
    sheep: Record<SheepId, Anchor>;
    fold: Anchor;
    spindle: Anchor;
    gates: Anchor[];
    balloon: Anchor;
  };
  bouncers: Bouncer[];
  /** Rock-like decoys in the stone ring and the bush clusters' centres (for sheep). */
  sampleRadius(normal: Vector3): number;
  isWater(position: Vector3): boolean;
  setView(position?: Vector3): void;
  update(time: number, dt: number): void;
  /** 0..1 how many sheep are home: windmill speed, fold lanterns. */
  setLife(amount: number): void;
  setGate(index: number, lit: boolean): void;
  setSpindle(amount: number): void;
  /** Finale: the giant bow pops at the spindle; 0..1. */
  setBow(amount: number): void;
  setFinale(amount: number): void;
  /** Balloon lift-off height (finale). */
  setBalloonLift(amount: number): void;
  materials: WorldMaterials;
  stats(): Record<string, number>;
}

const ZONES = [
  ['landing', 8, 0], ['fold', 42, 65], ['mesa', -18, 118], ['ring', 42, -62], ['bush', -38, -18],
  ['north', 75, 0], ['south', -72, 0], ['east', 5, 160], ['west', 5, -110], ['southeast', -40, 70],
] as const;

type Rand = () => number;

function setupBounds(mesh: Mesh): void {
  mesh.geometry.computeBoundingBox();
  mesh.geometry.computeBoundingSphere();
  computeBoundsTree.call(mesh.geometry, { targetLeafSize: 8 });
  mesh.raycast = acceleratedRaycast;
}

const northOf = (n: Vector3) => sphereTangent(n, new Vector3(0, 1, 0));
function headingAt(n: Vector3, bearingDeg: number): Vector3 {
  const north = northOf(n), east = new Vector3().crossVectors(north, n).normalize();
  const b = bearingDeg * Math.PI / 180;
  return north.multiplyScalar(Math.cos(b)).addScaledVector(east, Math.sin(b)).normalize();
}

/** A separately drawn piece with its own collectors, placed at a frame. */
class Part {
  readonly group = new Group();
  readonly solid: Collector; readonly detail: Collector; readonly foliage: Collector;
  readonly kit: Kit;
  constructor(readonly mats: WorldMaterials, colliders: ColliderStore, frame: Frame, seed: number) {
    const identity = new Matrix4();
    this.solid = new Collector('plain', mulberry32(900 + seed));
    this.detail = new Collector('glow', mulberry32(950 + seed));
    this.foliage = new Collector('sway', mulberry32(970 + seed));
    this.kit = new Kit(frame, new Layer(new CollectorSink(this.solid), identity), new Layer(new CollectorSink(this.detail), identity),
      new Layer(new CollectorSink(this.foliage), identity), new Layer(new CollectorSink(this.foliage), identity), new Layer(new ColliderSink(colliders), frame.matrix));
    this.group.matrixAutoUpdate = false;
    this.group.matrix.copy(frame.matrix);
  }
  /** A child group at a local point (the animated pivot). */
  pivot(x: number, y: number, z: number): Group {
    const pivot = new Group();
    pivot.position.set(x, y, z);
    this.group.add(pivot);
    return pivot;
  }
  mount(parent: Group, into: Group = this.group): this {
    for (const [collector, material, name] of [[this.solid, this.mats.solid, 'PartSolid'], [this.detail, this.mats.detail, 'PartDetail'], [this.foliage, this.mats.foliage, 'PartFoliage']] as const) {
      const geometry = collector.build();
      if (!geometry) continue;
      const mesh = new Mesh(geometry, material);
      mesh.name = name;
      into.add(mesh);
    }
    if (!this.group.parent) parent.add(this.group);
    return this;
  }
}

export async function createWorld2(): Promise<World2> {
  const group = new Group();
  group.name = 'TuftPlanet';
  const mats = createWorldMaterials();
  const colliders = new ColliderStore();
  const zones = ZONES.map(([id, lat, lon], i) => ({
    id, dir: dir(lat, lon),
    solid: new Collector('plain', mulberry32(100 + i)), detail: new Collector('glow', mulberry32(200 + i)),
    foliage: new Collector('sway', mulberry32(300 + i)), small: new Collector('sway', mulberry32(400 + i)),
  }));
  const zoneOf = (p: Vector3) => {
    const n = p.clone().normalize();
    let best = zones[0], score = -2;
    for (const zone of zones) { const d = zone.dir.dot(n); if (d > score) { score = d; best = zone; } }
    return best;
  };

  // Terrain first: everything else stands on its real (faceted) surface.
  const terrain = buildTerrain(56);
  const terrainMesh = new Mesh(terrain.geometry, mats.terrain);
  terrainMesh.name = 'Terrain';
  group.add(terrainMesh);
  const collisionMaterial = new MeshBasicMaterial({ side: DoubleSide });
  const terrainCollider = new Mesh(terrain.collider, collisionMaterial);
  terrainCollider.name = 'TerrainCollider';
  terrainCollider.visible = false;
  setupBounds(terrainCollider);
  const bvh = terrain.collider.boundsTree as MeshBVH;
  const ray = new Ray();
  const sampleRadius = (normal: Vector3) => {
    ray.set(new Vector3(), normal.clone().normalize());
    const hit = bvh.raycastFirst(ray, DoubleSide);
    return hit ? hit.distance : terrainRadius(normal.clone().normalize());
  };
  const ground = (n: Vector3, lift = 0) => { const u = n.clone().normalize(); return u.multiplyScalar(sampleRadius(u) + lift); };
  const frameAt = (n: Vector3, forward: Vector3, lift = 0) => makeFrame(ground(n, lift), forward);
  const frameLL = (lat: number, lon: number, bearing = 0, lift = 0) => { const n = dir(lat, lon); return frameAt(n, headingAt(n, bearing), lift); };
  const kitAt = (frame: Frame) => {
    const zone = zoneOf(frame.origin);
    const root = frame.matrix;
    return new Kit(frame, new Layer(new CollectorSink(zone.solid), root), new Layer(new CollectorSink(zone.detail), root),
      new Layer(new CollectorSink(zone.foliage), root), new Layer(new CollectorSink(zone.small), root), new Layer(new ColliderSink(colliders), root));
  };
  const facing = (from: Vector3, to: Vector3) => sphereTangent(from.clone().normalize(), to.clone().sub(from));
  const updaters: ((time: number, dt: number) => void)[] = [];
  const random = mulberry32(2024);

  /* --------------------------------------------------------------- balloon */
  const balloonN = dir(BALLOON.lat, BALLOON.lon);
  const balloonFrame = frameAt(balloonN, facing(balloonN, dir(SPAWN2.lat, SPAWN2.lon)));
  {
    const k = kitAt(balloonFrame);
    // basket on the ground (static), ropes go up into the moving envelope part
    for (let i = 0; i < 5; i++) {
      const y = 0.08 + i * 0.13;
      k.s.box(0.92, 0.13, 0.92, 0, y, 0, i % 2 ? '#c9935a' : '#b07a4f', { jitter: 0.02 });
    }
    k.s.box(1.0, 0.08, 1.0, 0, 0.72, 0, '#8a5a3c', { jitter: 0 });
    k.s.box(0.4, 0.3, 0.3, 0.75, 0.15, 0.2, '#e8b84a');
    k.s.box(0.3, 0.22, 0.3, 0.72, 0.41, 0.2, '#d9534f');
    for (const [x, z] of [[-0.6, 0.55], [0.55, -0.62], [-0.7, -0.4]]) k.s.ball(0.17, x, 0.15, z, '#f0d9a0', { detail: 0 });
    k.c.block(-0.5, -0.4, -0.5, 0.5, 0.78, 0.5);
    // a stake and the mooring rope
    k.s.cyl(0.05, 0.4, -1.1, -0.1, 0.4, C.woodDark, { seg: 5 });
    k.s.cable(-1.1, 0.26, 0.4, -0.46, 0.7, 0.3, 0.12, 0.018, C.rope, 6);
  }
  const balloonPart = new Part(mats, colliders, balloonFrame, 1);
  const envelope = balloonPart.pivot(0, 0, 0);
  {
    const k = balloonPart.kit;
    for (const [x, z] of [[-0.44, -0.44], [0.44, -0.44], [0.44, 0.44], [-0.44, 0.44]]) k.s.rod(x, 0.76, z, x * 1.6, 2.35, z * 1.6, 0.018, C.rope, { seg: 3 });
    k.s.cyl(0.7, 0.12, 0, 2.3, 0, '#8a5a3c', { seg: 10 });
    k.d.cyl(0.16, 0.25, 0, 1.95, 0, '#ffb347', { seg: 8, glow: GLOW2.burner, rTop: 0.08 });
    k.s.cyl(0.2, 0.18, 0, 1.78, 0, C.iron, { seg: 8 });
  }
  balloonPart.mount(group, envelope);
  {
    // knitted envelope with colored gores
    const profile = [[0.55, 2.42], [0.75, 2.6], [1.15, 3.0], [1.5, 3.55], [1.62, 4.1], [1.5, 4.65], [1.12, 5.08], [0.6, 5.32], [0.0, 5.4]].map(([x, y]) => new Vector2(x, y));
    const lathe = new LatheGeometry(profile, 14).toNonIndexed();
    lathe.deleteAttribute('uv');
    lathe.computeVertexNormals();
    const gores = ['#ffcf4a', '#ff8a5c', '#e8505b', '#4fb3e8', '#8fd16a', '#ff8fb1', '#cdb8f0'].map(hex => new Color(hex));
    const pos = lathe.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    for (let v = 0; v < pos.count; v += 3) {
      const x = (pos.getX(v) + pos.getX(v + 1) + pos.getX(v + 2)) / 3, z = (pos.getZ(v) + pos.getZ(v + 1) + pos.getZ(v + 2)) / 3;
      const index = Math.floor(((Math.atan2(z, x) / (Math.PI * 2) + 1) % 1) * 14);
      const y = (pos.getY(v) + pos.getY(v + 1) + pos.getY(v + 2)) / 3;
      const stripe = Math.floor(y * 3.2) % 2 ? 1 : 0.9;
      const c = gores[index % gores.length];
      for (let k = 0; k < 3; k++) { colors[(v + k) * 3] = c.r * stripe; colors[(v + k) * 3 + 1] = c.g * stripe; colors[(v + k) * 3 + 2] = c.b * stripe; }
    }
    lathe.setAttribute('color', new BufferAttribute(colors, 3));
    const mesh = new Mesh(lathe, mats.solid);
    mesh.name = 'BalloonEnvelope';
    envelope.add(mesh);
  }
  let balloonLift = 0;
  updaters.push(time => {
    envelope.position.y = Math.sin(time * 0.9) * 0.05 + balloonLift * 9;
    envelope.rotation.z = Math.sin(time * 0.6) * 0.025;
    envelope.rotation.y = time * 0.05;
    envelope.updateMatrixWorld();
  });

  /* ------------------------------------------------------------------ fold */
  const foldN = dir(FOLD.lat, FOLD.lon);
  const nellN = dir(NPCS2.find(n => n.id === 'nell')!.lat, NPCS2.find(n => n.id === 'nell')!.lon);
  const gateBearing = (() => {
    const t = facing(foldN, nellN), north = northOf(foldN), east = new Vector3().crossVectors(north, foldN);
    return Math.atan2(t.dot(east), t.dot(north)) * 180 / Math.PI;
  })();
  {
    const posts = 26;
    const gap = 1.25 / FOLD.radius; // gate opening (radians of the fence circle)
    const g = gateBearing * Math.PI / 180;
    let previous: Vector3 | null = null;
    for (let i = 0; i <= posts; i++) {
      const a = g + gap / 2 + (i / posts) * (Math.PI * 2 - gap);
      const n = offset(foldN, a * 180 / Math.PI, FOLD.radius);
      const p = ground(n);
      const frame = makeFrame(p, facing(n, foldN));
      const k = kitAt(frame);
      k.s.cyl(0.055, 0.78, 0, -0.08, 0, i % 2 ? C.woodLight : C.plank, { seg: 5 });
      k.s.cone(0.07, 0.08, 0, 0.7, 0, C.woodDark, { seg: 5 });
      if (previous) {
        const up = p.clone().normalize();
        const a1 = previous.clone().addScaledVector(previous.clone().normalize(), 0.32), b1 = p.clone().addScaledVector(up, 0.32);
        const a2 = previous.clone().addScaledVector(previous.clone().normalize(), 0.6), b2 = p.clone().addScaledVector(up, 0.6);
        const inv = new Matrix4().copy(frame.matrix).invert();
        const la1 = a1.applyMatrix4(inv), lb1 = b1.applyMatrix4(inv), la2 = a2.applyMatrix4(inv), lb2 = b2.applyMatrix4(inv);
        k.s.rod(la1.x, la1.y, la1.z, lb1.x, lb1.y, lb1.z, 0.03, C.woodLight, { seg: 4 });
        k.s.rod(la2.x, la2.y, la2.z, lb2.x, lb2.y, lb2.z, 0.03, C.plank, { seg: 4 });
        // collision: a thin wall along the span
        const mid = la1.clone().add(lb1).multiplyScalar(0.5);
        const len = la1.distanceTo(lb1);
        const yaw = Math.atan2(lb1.x - la1.x, lb1.z - la1.z);
        k.c.box(0.12, 1.2, len + 0.1, mid.x, 0.35, mid.z, undefined, { rot: [0, yaw, 0] });
      }
      previous = p;
    }
    // gate posts with a little arch sign
    for (const side of [-1, 1]) {
      const a = g + side * gap / 2;
      const n = offset(foldN, a * 180 / Math.PI, FOLD.radius);
      const k = kitAt(makeFrame(ground(n), facing(n, foldN)));
      k.s.cyl(0.08, 1.35, 0, -0.08, 0, C.woodDark, { seg: 6 });
      k.d.ball(0.1, 0, 1.38, 0, '#ffd27a', { glow: GLOW2.fold, detail: 0 });
      k.c.cyl(0.1, 1.4, 0, 0, 0, undefined, { seg: 6 });
    }
    // inside: hay bales, trough, shelter
    const inside = kitAt(frameAt(offset(foldN, gateBearing + 180, 1.1), facing(offset(foldN, gateBearing + 180, 1.1), foldN)));
    inside.s.box(1.3, 0.08, 0.7, 0, 1.15, -0.2, C.roofTeal, { rot: [0.18, 0, 0] });
    for (const x of [-0.6, 0.6]) inside.s.cyl(0.04, 1.2, x, 0, -0.5, C.woodDark, { seg: 4 });
    inside.s.box(0.7, 0.36, 0.42, -0.2, 0.18, -0.35, '#efd27a');
    inside.s.box(0.5, 0.32, 0.4, 0.45, 0.16, -0.3, '#e6c35e');
    inside.c.block(-0.6, -0.3, -0.6, 0.75, 0.4, -0.1);
    const trough = kitAt(frameAt(offset(foldN, gateBearing + 90, 1.35), facing(offset(foldN, gateBearing + 90, 1.35), foldN)));
    trough.s.box(0.8, 0.22, 0.3, 0, 0.11, 0, C.plank);
    trough.s.box(0.7, 0.04, 0.22, 0, 0.21, 0, '#7fc4e0');
    trough.c.block(-0.42, -0.3, -0.17, 0.42, 0.3, 0.17);
  }

  /* --------------------------------------------------------------- cottage */
  {
    const n = dir(COTTAGE.lat, COTTAGE.lon);
    const k = kitAt(frameAt(n, facing(n, foldN)));
    house(k, { w: 1.9, d: 1.6, floors: [1.45], wall: '#f6ead2', roofColor: '#e0705a', front: [['w', 'd', 'w']], sides: [1], back: [1], chimney: { x: 0.5, z: -0.3 }, glow: GLOW2.windows, shutters: '#4aa39a', flowerBoxes: false });
    k.s.box(0.5, 0.3, 0.3, -1.25, 0.15, 0.4, '#e8b84a');
    flowerPatch(k.at(0.9, 0, 1.15), random, 6, 0.35);
    flowerPatch(k.at(-0.9, 0, 1.1), random, 6, 0.35);
  }

  /* -------------------------------------------------------------- windmill */
  const millN = dir(WINDMILL.lat, WINDMILL.lon);
  const millFrame = frameAt(millN, facing(millN, dir(SPINDLE.lat, SPINDLE.lon)), 0);
  let sailSpeed = 0.15, sailAngle = 0, wheelAngle = 0;
  const sailPart = new Part(mats, colliders, millFrame, 2);
  const sails = sailPart.pivot(0, 3.25, 0.98);
  const wheelPart = new Part(mats, colliders, millFrame, 3);
  const wheel = wheelPart.pivot(1.1, 0.62, 0.9);
  {
    const k = kitAt(millFrame);
    k.s.cyl(1.05, 0.25, 0, -0.1, 0, C.stone, { seg: 8 });
    k.s.cyl(0.95, 2.9, 0, 0.12, 0, '#f4e9d2', { seg: 8, rTop: 0.68 });
    for (const y of [0.9, 1.9]) k.s.cyl(0.92 - y * 0.09, 0.08, 0, y, 0, C.woodLight, { seg: 8 });
    k.s.cone(0.9, 0.95, 0, 3.0, 0, '#4aa39a', { seg: 8 });
    k.s.box(0.5, 0.9, 0.12, 0, 0.55, 0.9, C.woodDark);
    k.d.box(0.36, 0.4, 0.08, 0, 1.75, 0.78, C.glassWarm, { glow: GLOW2.windows });
    k.d.box(0.3, 0.34, 0.08, 0.55, 2.35, 0.48, C.glassWarm, { glow: GLOW2.windows, rot: [0, 0.75, 0] });
    k.s.box(0.26, 0.26, 0.4, 0, 3.25, 0.75, C.woodDark);
    k.c.cyl(1.0, 3.2, 0, -0.2, 0, undefined, { seg: 8 });
    // spinning wheel bench and giant yarn balls
    k.s.box(0.7, 0.32, 0.45, 1.1, 0.16, 0.85, C.plank);
    k.s.cyl(0.03, 0.55, 1.1, 0.32, 0.85, C.woodDark, { seg: 4 });
    const balls: [number, number, number, string][] = [[-1.25, 0.32, 0.7, '#ff8fb1'], [-1.6, 0.26, 0.15, '#a9d8f5'], [-1.05, 0.25, 1.25, '#ffe39a'], [-1.4, 0.75, 0.55, '#cdb8f0']];
    for (const [x, y, z, color] of balls) {
      k.s.ball(y, x, y, z, color, { detail: 1 });
      k.s.rod(x - y * 0.7, y + y * 0.5, z, x + y * 0.7, y - y * 0.3, z + 0.1, 0.012, shade(color), { seg: 3 });
    }
    k.c.cyl(0.55, 0.8, -1.35, 0, 0.6, undefined, { seg: 8 });
  }
  {
    const k = sailPart.kit.at(0, 3.25, 0.98);
    k.s.barrelZ(0.12, 0.3, 0, 0, 0.05, C.woodDark);
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2;
      const arm = k.at(0, 0, 0.12, 0, 0, a);
      arm.s.box(0.08, 2.0, 0.06, 0, 1.05, 0, C.woodLight);
      arm.s.box(0.48, 1.55, 0.03, 0.27, 1.2, -0.02, i % 2 ? '#fbf6ea' : '#ffd9e4', { jitter: 0.02 });
      for (let j = 0; j < 4; j++) arm.s.box(0.5, 0.03, 0.05, 0.27, 0.5 + j * 0.42, 0.01, C.woodDark, { jitter: 0 });
    }
  }
  // the sail geometry was authored at the pivot height: move it so it spins around the hub
  sailPart.mount(group, sails);
  for (const child of sails.children) child.position.set(0, -3.25, -0.98);
  {
    const k = wheelPart.kit.at(1.1, 0.62, 0.9, Math.PI / 2);
    k.s.barrelZ(0.3, 0.04, 0, 0, 0, C.woodLight, { seg: 12 });
    for (let i = 0; i < 6; i++) k.s.box(0.03, 0.56, 0.03, 0, 0, 0, C.woodDark, { rot: [0, 0, i * Math.PI / 6] });
    k.s.barrelZ(0.05, 0.1, 0, 0, 0, C.woodDark);
  }
  wheelPart.mount(group, wheel);
  for (const child of wheel.children) child.position.set(-1.1, -0.62, -0.9);
  updaters.push((_time, dt) => {
    sailAngle += dt * sailSpeed;
    sails.rotation.z = sailAngle;
    wheelAngle += dt * sailSpeed * 3;
    wheel.rotation.x = wheelAngle;
  });

  /* --------------------------------------------------------------- spindle */
  const spindleN = dir(SPINDLE.lat, SPINDLE.lon);
  const spindleFrame = frameAt(spindleN, facing(spindleN, millN));
  {
    const k = kitAt(spindleFrame);
    k.s.cyl(0.42, 0.18, 0, -0.05, 0, C.stone, { seg: 8 });
    k.s.cyl(0.09, 1.55, 0, 0.1, 0, C.woodLight, { seg: 8, rTop: 0.05 });
    k.s.cyl(0.26, 0.06, 0, 0.3, 0, C.woodDark, { seg: 10 });
    k.s.cyl(0.2, 0.06, 0, 1.32, 0, C.woodDark, { seg: 10 });
    k.d.cyl(0.22, 0.9, 0, 0.38, 0, RIBBON_COLOR, { seg: 10, rTop: 0.17, glow: GLOW2.spindle });
    k.c.cyl(0.3, 1.5, 0, -0.1, 0, undefined, { seg: 8 });
  }
  const bowPart = new Part(mats, colliders, spindleFrame, 4);
  const bow = bowPart.pivot(0, 1.7, 0);
  {
    const k = bowPart.kit.at(0, 1.7, 0);
    const gold = RIBBON_COLOR, deep = '#e8a23e';
    for (const side of [-1, 1]) {
      k.s.ball(0.62, side * 0.68, 0.18, 0, gold, { detail: 1, scale: [1.05, 0.62, 0.42], rot: [0, 0, side * 0.35] });
      k.s.ball(0.42, side * 0.7, 0.18, 0.12, deep, { detail: 0, scale: [0.9, 0.5, 0.3], rot: [0, 0, side * 0.35] });
      k.s.box(0.28, 1.0, 0.06, side * 0.32, -0.45, 0.05, gold, { rot: [0, 0, side * 0.35] });
    }
    k.s.ball(0.24, 0, 0.12, 0.08, deep, { detail: 1 });
  }
  bowPart.mount(group, bow);
  for (const child of bow.children) child.position.set(0, -1.7, 0);
  bow.scale.setScalar(0.0001);
  bow.visible = false;

  /* ------------------------------------------------------------------ mesa */
  const mesaN = dir(MESA.lat, MESA.lon);
  {
    // flowers and a little flag on the top, crack lines on the walls
    const top = kitAt(frameAt(offset(mesaN, 40, 1.2), headingAt(offset(mesaN, 40, 1.2), 0)));
    top.s.cyl(0.03, 1.1, 0, 0, 0, C.woodDark, { seg: 4 });
    top.s.box(0.5, 0.3, 0.02, 0.26, 0.92, 0, '#ff8fb1', { jitter: 0 });
    for (let i = 0; i < 5; i++) flowerPatch(kitAt(frameAt(offset(mesaN, i * 72 + 20, 1.35), headingAt(mesaN, 0))), random, 5, 0.3);
    for (let i = 0; i < 9; i++) {
      const n = offset(mesaN, i * 40 + 10, MESA.wall + 0.25);
      if (MUSHROOMS.some(m => arc(dir(m.lat, m.lon), n) < 1.2)) continue;
      rock(kitAt(frameAt(n, facing(n, mesaN))), random, 0.35 + random() * 0.15, '#b7aecb', true);
    }
  }

  /* ------------------------------------------------------------- mushrooms */
  const bouncers: Bouncer[] = [];
  MUSHROOMS.forEach((m, index) => {
    const n = dir(m.lat, m.lon);
    const frame = frameAt(n, headingAt(n, index * 70));
    const part = new Part(mats, colliders, frame, 10 + index);
    const s = m.size;
    const capH = 0.2 * s, capR = 0.68 * s;
    part.kit.s.cyl(0.17 * s, capH, 0, -0.05, 0, '#fbf6ea', { seg: 8, rTop: 0.14 * s });
    part.kit.c.cyl(0.2 * s, capH, 0, -0.1, 0, undefined, { seg: 8 });
    // the cap is a flat-topped collider so the courier lands on it
    part.kit.c.cyl(capR, 0.14, 0, capH - 0.04, 0, undefined, { seg: 10, caps: 'both' });
    const cap = part.pivot(0, capH, 0);
    const capPart = new Part(mats, colliders, makeFrame(new Vector3(0, 10, 0), new Vector3(0, 0, 1)), 40 + index);
    const capColor = index % 2 ? '#ff8fb1' : '#e8505b';
    capPart.kit.s.cyl(capR, 0.14, 0, 0, 0, '#f6e2d0', { seg: 12, caps: 'both' });
    capPart.kit.s.ball(capR * 1.02, 0, 0.08, 0, capColor, { detail: 1, scale: [1, 0.26, 1] });
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2 + 0.4;
      capPart.kit.s.ball(0.09 * s, Math.cos(a) * capR * 0.62, 0.2 * s, Math.sin(a) * capR * 0.62, '#fff6ea', { detail: 0, scale: [1, 0.4, 1] });
    }
    capPart.kit.s.ball(0.1 * s, 0, 0.25 * s, 0, '#fff6ea', { detail: 0, scale: [1, 0.4, 1] });
    capPart.group.matrixAutoUpdate = true;
    capPart.group.matrix.identity();
    capPart.mount(cap, cap);
    part.mount(group);
    let squash = 1;
    updaters.push((_t, dt) => {
      squash = Math.max(0, squash - dt * 2.4);
      const wobble = Math.sin((1 - squash) * 18) * squash;
      cap.scale.set(1 + wobble * 0.18, 1 - wobble * 0.32, 1 + wobble * 0.18);
    });
    bouncers.push({
      top: frame.origin.clone().addScaledVector(frame.up, capH + 0.1), normal: frame.up.clone(), radius: capR * 0.95, power: m.power,
      squash() { squash = 1; },
    });
  });

  /* ------------------------------------------------------------ stone ring */
  const ringN = dir(STONE_RING.lat, STONE_RING.lon);
  {
    for (let i = 0; i < STONE_RING.stones; i++) {
      const a = i / STONE_RING.stones * 360 + 12;
      const n = offset(ringN, a, STONE_RING.radius);
      const k = kitAt(frameAt(n, facing(n, ringN)));
      const h = 0.85 + random() * 0.45;
      k.s.box(0.42, h, 0.3, 0, h / 2 - 0.1, 0, i % 2 ? '#bdb5cf' : '#aaa1c0', { rot: [(random() - 0.5) * 0.12, (random() - 0.5) * 0.3, (random() - 0.5) * 0.1] });
      k.s.box(0.44, 0.06, 0.32, 0, h - 0.12, 0, '#a9cf87', { jitter: 0 });
      k.c.box(0.46, h + 0.2, 0.34, 0, h / 2, 0);
    }
    // decoys: round grey rocks curled like a sleeping sheep
    for (const [b, d] of [[60, 0.75], [200, 0.7], [300, 0.62]]) {
      const n = offset(ringN, b, d);
      const k = kitAt(frameAt(n, headingAt(n, b)));
      k.s.ball(0.27, 0, 0.17, 0, '#b9b4c9', { detail: 1, scale: [1.25, 0.72, 1.05] });
      k.s.ball(0.13, 0.12, 0.3, 0.04, '#c6c1d4', { detail: 0, scale: [1, 0.7, 1] });
    }
  }

  /* ---------------------------------------------------------- bush clusters */
  for (const b of BUSHES) {
    const c = dir(b.lat, b.lon);
    for (let i = 0; i < 7; i++) {
      const a = i / 7 * 360;
      const n = offset(c, a, 0.82);
      const k = kitAt(frameAt(n, facing(n, c)));
      const s = 0.95 + random() * 0.2;
      k.f.ball(0.5 * s, 0, 0.5 * s, 0, i % 2 ? '#5fae6a' : '#79c27a', { detail: 1, sway: 0.4, swayHeight: 1.2, scale: [1.05, 1.05, 1] });
      k.f.ball(0.3 * s, 0.18, 0.86 * s, 0.05, '#8fd16a', { detail: 0, sway: 0.5, swayHeight: 1.2 });
      if (i % 3 === 0) k.f.octa(0.05, 0.2, 0.75, 0.42, '#f5a9c0', { sway: 0.6, swayHeight: 1.2 });
      k.c.cyl(0.46, 1.0, 0, -0.1, 0, undefined, { seg: 7 });
    }
  }

  /* -------------------------------------------------------- ribbon gates */
  const gateLevels: number[] = [0, 0, 0, 0];
  const gateTargets: number[] = [0, 0, 0, 0];
  const gateAnchors: Anchor[] = GATE_ANGLES.map((t, index) => {
    const n = ribbonPoint(t);
    const along = new Vector3().crossVectors(RIBBON_POLE, n).normalize();
    const frame = frameAt(n, along);
    const k = kitAt(frame);
    for (const side of [-1, 1]) {
      k.s.cyl(0.09, 2.0, side * 0.95, -0.1, 0, C.woodLight, { seg: 6 });
      for (let j = 0; j < 6; j++) k.s.cyl(0.1, 0.07, side * 0.95, 0.25 + j * 0.28, 0, j % 2 ? '#ff8fb1' : '#a9d8f5', { seg: 6 });
      k.c.cyl(0.12, 2.0, side * 0.95, -0.1, 0, undefined, { seg: 6 });
    }
    for (let j = 0; j <= 8; j++) {
      const a0 = Math.PI * j / 8, a1 = Math.PI * (j + 1) / 8;
      if (j < 8) k.s.rod(Math.cos(a0) * 0.95, 1.9 + Math.sin(a0) * 0.45, 0, Math.cos(a1) * 0.95, 1.9 + Math.sin(a1) * 0.45, 0, 0.07, C.woodLight, { seg: 5 });
    }
    k.d.ball(0.17, 0, 2.42, 0, RIBBON_COLOR, { detail: 1, glow: GLOW2.gate0 + index });
    k.d.ball(0.08, -0.95, 2.02, 0, RIBBON_COLOR, { detail: 0, glow: GLOW2.gate0 + index });
    k.d.ball(0.08, 0.95, 2.02, 0, RIBBON_COLOR, { detail: 0, glow: GLOW2.gate0 + index });
    return { position: frame.origin.clone(), normal: frame.up.clone(), forward: frame.forward.clone() };
  });
  updaters.push((_t, dt) => {
    for (let i = 0; i < 4; i++) {
      gateLevels[i] += (gateTargets[i] - gateLevels[i]) * (1 - Math.exp(-dt * 3));
      mats.setGlow(GLOW2.gate0 + i, [1.0, 0.82, 0.35], 0.15 + gateLevels[i] * 1.1);
    }
  });

  /* --------------------------------------------- stitched path around the planet */
  {
    const steps = Math.floor(Math.PI * 2 * R2 / 0.55);
    for (let i = 0; i < steps; i++) {
      const t = i / steps * Math.PI * 2;
      const n = ribbonPoint(t);
      if (arc(n, spindleN) < 0.8) continue;
      const along = new Vector3().crossVectors(RIBBON_POLE, n).normalize();
      const k = kitAt(frameAt(n, along, 0.0));
      k.g.box(0.075, 0.04, 0.26, 0, 0.012, 0, '#fff3d8', { jitter: 0 });
    }
  }

  /* ------------------------------------------------------------- scatter */
  const exclusions: { n: Vector3; r: number }[] = [
    { n: balloonN, r: 2.4 }, { n: dir(SPAWN2.lat, SPAWN2.lon), r: 1.6 }, { n: foldN, r: FOLD.radius + 0.9 }, { n: millN, r: 2.6 },
    { n: dir(COTTAGE.lat, COTTAGE.lon), r: 2.0 }, { n: spindleN, r: 1.4 }, { n: mesaN, r: MESA.wall + 0.8 }, { n: ringN, r: STONE_RING.radius + 0.9 },
    ...BUSHES.map(b => ({ n: dir(b.lat, b.lon), r: 1.9 })),
    ...MUSHROOMS.map(m => ({ n: dir(m.lat, m.lon), r: 1.3 })),
    ...SHEEP.map(s => ({ n: dir(s.lat, s.lon), r: s.roam + 2.0 })),
    ...NPCS2.map(n => ({ n: dir(n.lat, n.lon), r: 1.0 })),
    ...gateAnchors.map(g => ({ n: g.normal, r: 1.6 })),
  ];
  const free = (n: Vector3, margin: number, route = 1.0) => {
    if (ribbonDistance(n) < route) return false;
    for (const e of exclusions) if (arc(n, e.n) < e.r + margin) return false;
    // keep off the mesa walls
    const h = terrainRadius(n), h2 = terrainRadius(offset(n, 0, 0.3)), h3 = terrainRadius(offset(n, 90, 0.3));
    return Math.abs(h2 - h) < 0.22 && Math.abs(h3 - h) < 0.22;
  };
  const randomDir = (r: Rand) => {
    const y = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - y * y);
    return new Vector3(Math.cos(a) * s, y, Math.sin(a) * s);
  };
  const scatter = (count: number, margin: number, route: number, place: (k: Kit, r: Rand) => void, attempts = 12) => {
    const r = random;
    for (let i = 0; i < count; i++) {
      for (let tries = 0; tries < attempts; tries++) {
        const n = randomDir(r);
        if (!free(n, margin, route)) continue;
        const k = kitAt(frameAt(n, headingAt(n, r() * 360)));
        place(k, r);
        exclusions.push({ n, r: margin * 0.8 });
        break;
      }
    }
  };
  const LEAVES: [string, string][] = [['#6fbf7a', '#94d38a'], ['#5aa88f', '#7fc9a8'], ['#f2a7c3', '#f8c6d8'], ['#9fcf6a', '#c2e38c']];
  scatter(30, 0.9, 1.3, (k, r) => { const [leaf, leafAlt] = LEAVES[Math.floor(r() * LEAVES.length)]; roundTree(k, r, { scale: 0.85, leaf, leafAlt }); });
  scatter(14, 0.8, 1.3, (k, r) => pineTree(k, r, { scale: 0.75, leaf: '#4f9a78', leafAlt: '#6db98f' }));
  scatter(8, 0.7, 1.3, (k, r) => poplar(k, r, { scale: 0.8 }));
  scatter(40, 0.55, 1.1, (k, r) => bush(k, r, { scale: 1.1, color: r() > 0.5 ? '#7fc47a' : '#6fb58c', berries: r() > 0.7 ? '#ff8fb1' : null }));
  // wool plants: fluffy cotton puffs on thin stems (where the clouds' wool grows)
  scatter(46, 0.45, 0.6, (k, r) => {
    for (let i = 0; i < 4; i++) {
      const a = r() * Math.PI * 2, d = r() * 0.28, h = 0.28 + r() * 0.25;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      k.g.blade(0.035, h, x, 0, z, '#6aa864', { sway: 1, swayHeight: h + 0.1, rot: [0, r() * 6, 0] });
      k.g.ball(0.07 + r() * 0.03, x, h + 0.03, z, '#fffaf0', { sway: 1, swayHeight: h + 0.1, detail: 0 });
    }
  });
  scatter(60, 0.3, 0.45, (k, r) => flowerPatch(k, r, 6, 0.5, ['#ff8fb1', '#ffe39a', '#cdb8f0', '#fff3d0', '#a9d8f5']));
  scatter(26, 0.45, 1.0, (k, r) => rock(k, r, 0.3 + r() * 0.2, '#bdb5cf'));
  scatter(14, 0.4, 1.0, (k, r) => stump(k, r));
  scatter(24, 0.25, 0.5, (k, r) => { for (let i = 0; i < 3; i++) tinyMushroom(k.at((r() - 0.5) * 0.4, 0, (r() - 0.5) * 0.4), r, r() > 0.5 ? '#ff8fb1' : '#e8505b'); });
  scatter(1300, 0.06, 0.25, (k, r) => grassTuft(k, r, r() > 0.6 ? '#94d38a' : '#b6dd8b'), 4);

  /* -------------------------------------------------------------- meshes */
  let triangles = 0;
  const casters: { mesh: Mesh; dir: Vector3 }[] = [];
  const fineDetail: Mesh[] = [];
  for (const zone of zones) {
    for (const [collector, material, name] of [[zone.solid, mats.solid, 'Solid'], [zone.detail, mats.detail, 'Detail'], [zone.foliage, mats.foliage, 'Foliage'], [zone.small, mats.small, 'Small']] as const) {
      const geometry = collector.build();
      if (!geometry) continue;
      const mesh = new Mesh(geometry, material);
      mesh.name = `${name}:${zone.id}`;
      group.add(mesh);
      triangles += collector.triangles;
      if (material === mats.solid || material === mats.foliage) casters.push({ mesh, dir: zone.dir });
      else fineDetail.push(mesh);
    }
  }
  const structureGeometry = colliders.build()!;
  const structures = new Mesh(structureGeometry, new MeshBasicMaterial());
  structures.name = 'Structures';
  structures.visible = false;
  setupBounds(structures);
  const colliderMeshes = [terrainCollider, structures];

  /* ------------------------------------------------------------- anchors */
  const anchorLL = (lat: number, lon: number, faceLat: number, faceLon: number): Anchor => {
    const n = dir(lat, lon);
    return { position: ground(n), normal: n, forward: facing(n, dir(faceLat, faceLon)) };
  };
  const npcs = Object.fromEntries(NPCS2.map(npc => [npc.id, anchorLL(npc.lat, npc.lon, npc.faceLat, npc.faceLon)])) as Record<Npc2Id, Anchor>;
  // Authored spots: Nell just outside the fold gate, Fennel at his spinning bench,
  // Button the stowaway sitting on the balloon basket rim.
  {
    const gateOut = offset(foldN, gateBearing, FOLD.radius + 0.75);
    npcs.nell = { position: ground(gateOut), normal: gateOut, forward: facing(gateOut, dir(SPAWN2.lat, SPAWN2.lon)) };
    const bench = new Vector3(1.15, 0, 1.75).applyMatrix4(millFrame.matrix).normalize();
    npcs.fennel = { position: ground(bench), normal: bench, forward: facing(bench, spindleN) };
    const rim = new Vector3(0.18, 0.79, 0.1).applyMatrix4(balloonFrame.matrix);
    npcs.button = { position: rim, normal: rim.clone().normalize(), forward: balloonFrame.forward.clone() };
  }
  const sheep = Object.fromEntries(SHEEP.map(s => {
    const n = dir(s.lat, s.lon);
    const lift = s.kind === 'mesa' ? 0 : 0;
    return [s.id, { position: ground(n, lift), normal: n, forward: headingAt(n, (s.lat * 7 + s.lon) % 360) }];
  })) as Record<SheepId, Anchor>;
  const spawnN = dir(SPAWN2.lat, SPAWN2.lon);
  const anchors: World2['anchors'] = {
    spawn: { position: ground(spawnN), normal: spawnN, forward: facing(spawnN, dir(SPAWN2.faceLat, SPAWN2.faceLon)) },
    npcs, sheep,
    fold: { position: ground(foldN), normal: foldN, forward: headingAt(foldN, gateBearing) },
    spindle: { position: ground(spindleN), normal: spindleN, forward: spindleFrame.forward.clone() },
    gates: gateAnchors,
    balloon: { position: ground(balloonN), normal: balloonN, forward: balloonFrame.forward.clone() },
  };

  const sun = new Vector3();
  let camera: { position: Vector3 } | undefined;
  const baseHook = terrainMesh.onBeforeRender;
  terrainMesh.onBeforeRender = function (r, sc, c, g, m, gr) { camera = c; baseHook.call(this, r, sc, c, g, m, gr); };
  let finale = 0;
  return {
    group, radius: R2, groundMeshes: [terrainCollider], obstacleMeshes: [structures], colliderMeshes, spawnNormal: spawnN.clone(), anchors, bouncers,
    materials: mats,
    sampleRadius,
    isWater: () => false,
    setView() {},
    update(time, dt) {
      for (const run of updaters) run(time, dt);
      sun.copy(mats.solid.uniforms.uLightPosition.value).normalize();
      if (camera) {
        const far = camera.position.length() > 24;
        for (const mesh of fineDetail) if (mesh.visible === far) mesh.visible = !far;
      }
      for (const caster of casters) {
        const facingSun = caster.dir.dot(sun) > -0.15;
        if (caster.mesh.castShadow !== facingSun) caster.mesh.castShadow = facingSun;
      }
    },
    setLife(amount) {
      sailSpeed = 0.15 + amount * 1.6;
      mats.setGlow(GLOW2.fold, [1.0, 0.82, 0.45], 0.2 + amount * 0.9);
    },
    setGate(index, lit) { gateTargets[index] = lit ? 1 : 0; },
    setSpindle(amount) { mats.setGlow(GLOW2.spindle, [1.0, 0.8, 0.3], amount * 1.3); },
    setBow(amount) {
      bow.visible = amount > 0.001;
      const t = Math.min(1, amount);
      const pop = t < 1 ? 1 + Math.sin(t * Math.PI) * 0.35 : 1;
      bow.scale.setScalar(Math.max(0.0001, t * pop * 1.1));
    },
    setFinale(amount) {
      finale = amount;
      mats.setGlow(GLOW2.windows, [1.1, 0.82, 0.42], amount * 0.9);
      mats.setGlow(GLOW2.burner, [1.2, 0.7, 0.3], 0.35 + amount * 0.8);
    },
    setBalloonLift(amount) { balloonLift = amount; },
    stats() {
      return { staticTriangles: triangles, terrainTriangles: terrain.geometry.getAttribute('position').count / 3, structureTriangles: structureGeometry.getAttribute('position').count / 3, finale };
    },
  };
}

function shade(color: ColorLike): string {
  return '#' + new Color(color as string).multiplyScalar(0.8).getHexString();
}
