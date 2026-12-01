import { Color, Group, Matrix4, Object3D, Sphere, Vector3, type ShaderMaterial } from 'three';
import * as P from '../character/parts';
import { Pose, Rig, SkinBuilder, type Bone, type Place, type Raw, type SkinMesh } from '../character/skin';
import { characterMaterials } from '../character/materials';
import { createToonMaterial, PALETTE } from '../art/toon';
import { Random, TAU, clamp, damp, lerp, smoothstep } from '../character/animator';

/** Cloud sheep (云朵羊) for Tuft Planet: a chunky, always-colored quadruped
 * built from overlapping wool balls, with its own procedural animator.
 * Rig: root (scale) > body (squash about the feet) > trunk (wool) > neck > head.
 * Units at scale 1: ~0.75 long, ~0.56 to the top of the wool, feet at the
 * origin, +Y up, +Z forward. Draw calls: body + ink (+ bow while shown). */

export type SheepMode = 'stand' | 'graze' | 'sleep' | 'hop' | 'float' | 'curl' | 'peek' | 'cheer';

export interface SheepPose {
  dt: number;
  /** 0 idle … 1 walking … 1.6 running (legs cycle faster) */
  moving: number;
  mode: SheepMode;
  /** 0..1 progress through one hop (used when mode === 'hop'): crouch, airborne tuck, landing squash. The caller moves the group; you animate body/legs only. */
  hop?: number;
  /** Mouth open + head lifted for a bleat ("baa"). */
  bleat?: boolean;
  /** Character-local point to look at (or null). */
  look?: Vector3 | null;
  /** Show a knitted yarn bow on the neck (after being lassoed). */
  bow?: boolean;
}

export interface SheepCharacter {
  group: Group;
  height: number;
  update(pose: SheepPose): void;
  setBowColor(color: string): void;
  /** Additive extras: `bow` follows the knot of the bow (tie a lasso/balloon string
   * here), `head` the skull center. Children of `group`. */
  attachments: { bow: Object3D; head: Object3D };
  /** Triangles / draw calls of this sheep (bow included). */
  stats(): { triangles: number; drawCalls: number };
  dispose(): void;
}

const MODES: SheepMode[] = ['stand', 'graze', 'sleep', 'hop', 'float', 'curl', 'peek', 'cheer'];
const LEG_COLOR = '#4a4458', HOOF = '#2c2836', EYE_WHITE = '#fbf7f0', BLUSH = '#f597ad', EAR_IN = '#f3a6b8';
const TRUNK_Y = 0.33;
/** Head size multiplier (big Messenger-like heads). */
const HEAD = 1.22;
/** [name, x, z] of each hip in trunk space. */
const LEGS = [['FL', 0.1, 0.14], ['FR', -0.1, 0.14], ['BL', 0.1, -0.15], ['BR', -0.1, -0.15]] as const;
type LegName = typeof LEGS[number][0];
const front = (name: LegName) => name[0] === 'F';
/** Skull ellipsoid in head space. */
const SKULL = { y: 0.01, rx: 0.1, ry: 0.1, rz: 0.105 };

interface SheepBuild {
  rig: Rig;
  meshes: SkinMesh[];
  bowMaterial: ShaderMaterial;
  bowMesh?: SkinMesh;
}

function luminance(color: Color): number { return 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b; }

/** Point and outward orientation on the skull surface (head space). */
function skullPoint(x: number, y: number, lift = 0): { at: [number, number, number]; rot: [number, number, number] } {
  const dy = y - SKULL.y;
  const q = 1 - (x / SKULL.rx) ** 2 - (dy / SKULL.ry) ** 2;
  const z = SKULL.rz * Math.sqrt(Math.max(0.02, q));
  const nx = x / SKULL.rx ** 2, ny = dy / SKULL.ry ** 2, nz = z / SKULL.rz ** 2;
  const length = Math.hypot(nx, ny, nz);
  return { at: [x + (nx / length) * lift, y + (ny / length) * lift, z + (nz / length) * lift], rot: [-Math.asin(ny / length), Math.atan2(nx, nz), 0] };
}

function buildSheep(wool: string, face: string, seed: number): SheepBuild {
  const rig = new Rig();
  const skin = new SkinBuilder(rig);
  const materials = characterMaterials();
  const part = (bone: Bone, raw: Raw, color: string | Color, place?: Place) => skin.add('body', bone, raw, color, place);
  const ink = (bone: Bone, raw: Raw, place?: Place) => skin.add('ink', bone, raw, PALETTE.ink, place);
  const bowPart = (bone: Bone, raw: Raw, color: string, place?: Place) => skin.add('thread', bone, raw, color, place);
  const random = new Random(seed);
  const jitter = (amount: number) => (random.next() - 0.5) * 2 * amount;

  const faceColor = new Color(face);
  const dark = luminance(faceColor) < 0.3;
  const woolColor = new Color(wool);
  const light = woolColor.clone().lerp(new Color('#ffffff'), 0.3);
  const deep = woolColor.clone().multiplyScalar(0.9);

  // --- skeleton ---------------------------------------------------------------
  const root = rig.add('root', null, [0, 0, 0], 'YXZ');
  const body = rig.add('body', root, [0, 0, 0], 'YXZ');
  const trunk = rig.add('trunk', body, [0, TRUNK_Y, 0], 'YXZ');
  const neck = rig.add('neck', trunk, [0, -0.01, 0.2], 'YXZ');
  const head = rig.add('head', neck, [0, 0.08, 0.12], 'YXZ');
  const tuft = rig.add('tuft', head, [0, 0.095, -0.012], 'YXZ');
  const eyeAt = skullPoint(0.05, 0.032, -0.004).at;
  const eyes = { L: rig.add('eyeL', head, eyeAt, 'YXZ'), R: rig.add('eyeR', head, [-eyeAt[0], eyeAt[1], eyeAt[2]], 'YXZ') };
  const lids = { L: rig.add('lidL', head, [eyeAt[0], eyeAt[1], eyeAt[2] + 0.006], 'YXZ'), R: rig.add('lidR', head, [-eyeAt[0], eyeAt[1], eyeAt[2] + 0.006], 'YXZ') };
  const ears = { L: rig.add('earL', head, [0.088, 0.048, -0.012], 'XZY'), R: rig.add('earR', head, [-0.088, 0.048, -0.012], 'XZY') };
  const mouth = rig.add('mouth', head, [0, -0.074, 0.111], 'XZY');
  const tail = rig.add('tail', trunk, [0, 0.06, -0.26], 'XZY');
  const bow = rig.add('bow', neck, [0, -0.09, 0.15], 'YXZ');
  for (const [name, x, z] of LEGS) {
    const leg = rig.add(`leg${name}`, trunk, [x, -0.16, z], 'XZY');
    const shin = rig.add(`shin${name}`, leg, [0, -0.075, 0], 'XZY');
    rig.add(`hoof${name}`, shin, [0, -0.06, 0], 'XZY');
  }

  // --- wool: a lumpy cloud of balls (seeded jitter so every sheep differs) --------------
  part(trunk, P.ellipsoid(0.22, 0.19, 0.27, 10, 7), woolColor);
  const lumps: [number, number, number, number, Color][] = [
    [0, 0.125, 0.1, 0.13, light], [0, 0.145, -0.06, 0.14, light], [0, 0.105, -0.19, 0.12, light],
    [0.14, 0.07, 0.11, 0.115, woolColor], [-0.14, 0.07, 0.11, 0.115, woolColor],
    [0.15, 0.06, -0.1, 0.12, woolColor], [-0.15, 0.06, -0.1, 0.12, woolColor],
    [0.16, -0.075, 0.01, 0.115, deep], [-0.16, -0.075, 0.01, 0.115, deep],
    [0, -0.04, -0.24, 0.12, woolColor], [0, -0.03, 0.22, 0.125, woolColor],
  ];
  for (const [x, y, z, r, color] of lumps) {
    const rr = r * (1 + jitter(0.08));
    part(trunk, P.ellipsoid(rr, rr * 0.95, rr, 8, 5), color, { at: [x + jitter(0.012), y + jitter(0.012), z + jitter(0.015)], rot: [jitter(0.5), jitter(3), 0] });
  }
  part(tail, P.ellipsoid(0.055, 0.052, 0.05, 7, 4), light, { at: [0, 0.0, -0.025] });
  part(tail, P.ellipsoid(0.036, 0.034, 0.034, 6, 4), light, { at: [0, 0.034, -0.05] });

  // --- head: smooth face, muzzle, tuft, floppy ears ---------------------------------
  part(head, P.ellipsoid(SKULL.rx, SKULL.ry, SKULL.rz, 11, 7), faceColor, { at: [0, SKULL.y, 0] });
  part(head, P.ellipsoid(0.074, 0.066, 0.074, 10, 6), faceColor, { at: [0, -0.04, 0.05] });
  const nose = dark ? '#e7899f' : '#d9868c';
  part(head, P.ellipsoid(0.022, 0.014, 0.012, 7, 4), nose, { at: [0, -0.024, 0.118], rot: [-0.25, 0, 0] });
  for (const [x, y, z, r] of [[0, 0.022, 0.018, 0.05], [0.046, 0.0, -0.006, 0.042], [-0.046, 0.0, -0.006, 0.042]] as const) {
    part(tuft, P.ellipsoid(r, r * 0.92, r, 6, 4), light, { at: [x, y, z] });
  }
  for (const [side, sign] of [['L', 1], ['R', -1]] as const) {
    const leaf = (k: number): P.ProfilePoint[] => [{ r: 0, y: 0.008 }, { r: 0.032 * k, y: -0.022 }, { r: 0.034 * k, y: -0.06 }, { r: 0.02 * k, y: -0.095 }, { r: 0, y: -0.11 * k }];
    part(ears[side], P.lathe(leaf(1), 7), faceColor, { scale: [1, 1, 0.45] });
    part(ears[side], P.lathe(leaf(0.72), 6), EAR_IN, { at: [0, -0.01, 0.01], scale: [1, 1, 0.22] });
    // eyes: dark faces get white eyes with ink pupils; light faces plain ink dots
    if (dark) {
      part(eyes[side], P.ellipsoid(0.03, 0.035, 0.014, 7, 5), EYE_WHITE);
      ink(eyes[side], P.ellipsoid(0.018, 0.023, 0.008, 6, 4), { at: [-sign * 0.003, -0.004, 0.011] });
      part(eyes[side], P.disc(0.0065, 6), '#ffffff', { at: [-sign * 0.008, 0.005, 0.0195] });
    } else {
      ink(eyes[side], P.ellipsoid(0.021, 0.027, 0.011, 7, 4));
      part(eyes[side], P.disc(0.006, 6), '#ffffff', { at: [-sign * 0.006, 0.008, 0.0112] });
    }
    // closed-eye arc (shown when sleeping / curled / cheering)
    const lid = P.torus(0.022, 0.0058, 8, 3, Math.PI);
    if (dark) part(lids[side], lid, '#f4e4ec'); else ink(lids[side], lid);
    const cheek = skullPoint(sign * 0.074, -0.028, 0.002);
    part(head, P.disc(0.021, 8), BLUSH, { at: cheek.at, rot: cheek.rot, scale: [1, 0.72, 1] });
  }
  if (dark) part(mouth, P.halfDisc(8), '#f08aa5', { rot: [0.59, 0, 0], scale: [0.026, 0.026, 1] });
  else ink(mouth, P.halfDisc(8), { rot: [0.59, 0, 0], scale: [0.026, 0.026, 1] });

  // --- legs ------------------------------------------------------------------
  for (const [name] of LEGS) {
    part(rig.bone(`leg${name}`), P.limb(0.04, 0.036, 0.075, 6, 1), LEG_COLOR);
    part(rig.bone(`shin${name}`), P.limb(0.036, 0.034, 0.06, 6, 1), LEG_COLOR);
    part(rig.bone(`hoof${name}`), P.ellipsoid(0.039, 0.024, 0.043, 6, 4), HOOF, { at: [0, -0.01, 0.006] });
  }

  // --- knitted bow under the chin (tinted by its own material) -------------------
  bowPart(bow, P.torus(0.086, 0.012, 12, 3), '#ffffff', { at: [0, 0.05, -0.06], rot: [-0.58, 0, 0] });
  for (const sign of [1, -1]) {
    bowPart(bow, P.torus(0.03, 0.014, 9, 3), '#ffffff', { at: [sign * 0.04, 0.006, 0.01], rot: [0.2, sign * 0.25, sign * -0.35], scale: [1.35, 0.85, 0.7] });
    bowPart(bow, P.box(0.022, 0.05, 0.009), '#e4e4e4', { at: [sign * 0.017, -0.036, 0.014], rot: [0.25, 0, sign * 0.35] });
  }
  bowPart(bow, P.ellipsoid(0.021, 0.023, 0.017, 6, 4), '#d6d6d6', { at: [0, 0, 0.018] });

  const bowMaterial = createToonMaterial({ vertexColors: true, alwaysAlive: true, name: 'SheepBow' });
  const bounds = new Sphere(new Vector3(0, 0.3, 0.05), 0.72);
  const meshes = skin.build({ body: materials.player, ink: materials.ink, thread: bowMaterial }, bounds);
  return { rig, meshes, bowMaterial, bowMesh: meshes.find(mesh => mesh.channel === 'thread') };
}

// ---------------------------------------------------------------------------

class SheepAnimator {
  private readonly ix: Record<string, number>;
  private readonly base: Pose;
  private readonly final: Pose;
  private readonly scratch: Pose;
  private readonly random: Random;
  private readonly springs = new Map<string, [number, number]>();
  private readonly w = {} as Record<SheepMode, number>;
  private readonly wn = {} as Record<SheepMode, number>;
  private readonly offset: number;
  private t = 0;
  private dt = 0;
  private phase = 0;
  private move = 0;
  private bleat = 0;
  private bow = 0;
  private hopAir = 0;
  private hopU = 0;
  private lift = 0;
  private prevVertical = 0;
  private vy = 0;
  private blinkAt: number;
  private blinkT = -1;
  private flickAt: number;
  private flickT = -1;
  private flickSide = 1;
  private glanceAt: number;
  private glanceYaw = 0;
  private glancePitch = 0;
  private lookYaw = 0;
  private lookPitch = 0;
  private lookW = 0;
  private wagAt: number;
  private wagT = -1;
  bowScale = 0;

  constructor(private readonly build: SheepBuild, private readonly S: number, seed: number) {
    this.ix = build.rig.ix;
    this.base = build.rig.makePose();
    this.final = build.rig.makePose();
    this.scratch = build.rig.makePose();
    this.random = new Random(seed);
    this.offset = seed * 37;
    this.blinkAt = this.random.range(0.5, 3);
    this.flickAt = this.random.range(1, 4);
    this.glanceAt = this.random.range(0.5, 2.5);
    this.wagAt = this.random.range(2, 6);
    for (const mode of MODES) { this.w[mode] = mode === 'stand' ? 1 : 0; this.wn[mode] = this.w[mode]; }
  }

  private spring(key: string, target: number, k = 120, c = 11): number {
    let s = this.springs.get(key);
    if (!s) { s = [target, 0]; this.springs.set(key, s); }
    const steps = Math.max(1, Math.ceil(this.dt / 0.008));
    const h = this.dt / steps;
    for (let i = 0; i < steps; i++) { s[1] += (k * (target - s[0]) - c * s[1]) * h; s[0] += s[1] * h; }
    return s[0];
  }

  /** Snap every eased weight to the requested pose (spawning, teleports). */
  snap(pose: SheepPose): void {
    for (const mode of MODES) this.w[mode] = mode === pose.mode ? 1 : 0;
    this.move = clamp(pose.moving, 0, 1.6);
    this.bow = pose.bow ? 1 : 0;
    this.springs.delete('bowPop');
  }

  update(pose: SheepPose): void {
    const dt = clamp(pose.dt, 0, 0.1);
    this.dt = dt;
    this.t += dt;
    const t = this.t, ix = this.ix, S = this.S;
    const w = this.w, wn = this.wn;

    // --- eased state ---------------------------------------------------------
    let sum = 0;
    for (const mode of MODES) { w[mode] = damp(w[mode], mode === pose.mode ? 1 : 0, mode === pose.mode ? 7 : 6, dt); sum += w[mode]; }
    for (const mode of MODES) wn[mode] = w[mode] / (sum || 1);
    this.move = damp(this.move, clamp(pose.moving, 0, 1.6), 9, dt);
    const m = this.move;
    const walkW = smoothstep(0.04, 0.3, m) * clamp(wn.stand + wn.graze + 0.5 * wn.cheer + 0.4 * wn.peek);
    const runW = smoothstep(1.0, 1.5, m);
    this.phase += dt * TAU * (1.3 + 1.9 * Math.min(m, 1.6));
    const phase = this.phase;
    this.bleat = damp(this.bleat, pose.bleat ? 1 : 0, pose.bleat ? 14 : 8, dt);
    this.bow = damp(this.bow, pose.bow ? 1 : 0, 10, dt);
    this.hopU = clamp(pose.hop ?? 0);
    let lift = 0;

    // --- base: idle + trot ---------------------------------------------------------
    const B = this.base.reset();
    B.scale(ix.root, S, S, S);
    B.scale(ix.head, HEAD, HEAD, HEAD);
    const breath = Math.sin(t * 2.2 + this.offset);
    const jiggle = this.spring('jiggle', clamp(0.035 * this.vy, -0.08, 0.08), 160, 7);
    B.scale(ix.trunk, 1 + 0.01 * breath - 0.5 * jiggle, 1 + 0.02 * breath + jiggle + 0.035 * Math.cos(2 * phase) * walkW, 1 + 0.006 * breath + 0.07 * runW * walkW);
    // tail: an occasional happy wag burst
    if (this.wagT < 0 && t > this.wagAt) this.wagT = 0;
    let wag = 0;
    if (this.wagT >= 0) {
      this.wagT += dt;
      wag = Math.sin(clamp(this.wagT / 0.9) * Math.PI);
      if (this.wagT > 0.9) { this.wagT = -1; this.wagAt = t + this.random.range(2.5, 7); }
    }
    wag = Math.max(wag, wn.cheer, 0.6 * wn.float, 0.5 * walkW);
    B.rot(ix.tail, -0.35 + 0.1 * breath, 0, wag * 0.55 * Math.sin(t * 15));
    // idle weight shift
    B.addRot(ix.trunk, 0, 0, 0.025 * Math.sin(t * 0.5 + this.offset) * (1 - walkW));
    if (walkW > 0.002) {
      const A = lerp(0.48, 0.72, runW) * (0.45 + 0.55 * Math.min(1, m)) * walkW;
      for (const [name, off] of [['FL', 0], ['BR', 0], ['FR', Math.PI], ['BL', Math.PI]] as const) {
        const phi = phase + off + (front(name) ? 0 : 0.25);
        const s = A * Math.sin(phi);
        const up = Math.max(0, Math.cos(phi));
        B.addRot(ix[`leg${name}`], -s, 0, 0);
        B.addRot(ix[`shin${name}`], (0.12 + lerp(0.8, 1.2, runW) * up ** 1.5) * walkW * (front(name) ? 1 : 0.75), 0, 0);
        B.addRot(ix[`hoof${name}`], (s * 0.4 - 0.5 * up) * walkW, 0, 0);
      }
      B.addRot(ix.trunk, 0.05 * Math.sin(2 * phase + 0.6) * walkW - 0.04 * runW, 0.05 * Math.sin(phase) * walkW, 0.035 * Math.sin(phase) * walkW);
      B.addRot(ix.neck, (-0.07 * Math.sin(2 * phase) - 0.12 * runW) * walkW, -0.04 * Math.sin(phase) * walkW, 0);
      lift += lerp(0.012, 0.04, runW) * walkW * Math.abs(Math.sin(phase + 0.4));
    }

    // --- mode layers -------------------------------------------------------------
    const F = this.final.copy(B);
    this.hopAir = 0;
    for (const mode of MODES) {
      const weight = wn[mode];
      if (mode === 'stand' || weight < 0.002) continue;
      this.scratch.copy(B);
      this.layer(this.scratch, mode, t);
      F.blendDelta(this.scratch, B, weight);
    }
    const cheerBounce = Math.abs(Math.sin(t * 6.5));
    lift += 0.1 * cheerBounce * wn.cheer;

    // --- bleat ---------------------------------------------------------------
    const bleat = this.bleat;
    F.addRot(ix.neck, -0.38 * bleat, 0, 0);
    F.addRot(ix.head, -0.22 * bleat, 0, 0.05 * bleat * Math.sin(t * 22));
    F.addRot(ix.trunk, -0.04 * bleat, 0, 0);

    // --- look ------------------------------------------------------------------
    this.updateLook(pose.look ?? null, dt);
    F.addRot(ix.neck, this.lookPitch * 0.5, this.lookYaw * 0.55, 0);
    F.addRot(ix.head, this.lookPitch * 0.5, this.lookYaw * 0.45, -this.lookYaw * 0.12);

    // --- vertical signal (drives ear flop + wool jiggle) ---------------------------
    const vertical = lift + 0.12 * wn.hop * this.hopAir;
    const vy = dt > 0 ? clamp((vertical - this.prevVertical) / dt, -3, 3) : 0;
    this.prevVertical = vertical;
    this.vy = vy;

    // --- ears ------------------------------------------------------------------
    if (this.flickT < 0 && t > this.flickAt) { this.flickT = 0; this.flickSide = this.random.next() < 0.5 ? 1 : -1; }
    let flick = 0;
    if (this.flickT >= 0) {
      this.flickT += dt;
      flick = Math.sin(clamp(this.flickT / 0.32) * Math.PI * 3) * (1 - clamp(this.flickT / 0.32)) * 0.6;
      if (this.flickT > 0.32) { this.flickT = -1; this.flickAt = t + this.random.range(1.5, 5) * (1 + 2 * (wn.sleep + wn.curl)); }
    }
    const earOut = 1.32 * wn.stand + 1.15 * wn.graze + 0.95 * wn.sleep + 1.4 * wn.hop + 1.6 * wn.float + 0.3 * wn.curl + 1.45 * wn.peek + 1.45 * wn.cheer;
    const earPitch = 0.3 * wn.graze + 0.45 * wn.sleep + 1.1 * wn.curl - 0.15 * wn.peek - 0.35 * bleat;
    for (const [side, sign] of [['L', 1], ['R', -1]] as const) {
      const flop = this.spring(`ear${side}`, -0.35 * vy + 0.4 * wn.cheer * Math.sin(t * 13 + sign), 60, 4.5);
      const f = this.flickSide === sign ? flick : 0;
      F.rot(ix[`ear${side}`], -0.15 + earPitch + 0.3 * f, 0, sign * (earOut + flop + f + 0.04 * Math.sin(t * 1.3 + sign)));
    }

    // --- face ------------------------------------------------------------------
    if (this.blinkT < 0 && t > this.blinkAt) this.blinkT = 0;
    let blink = 0;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      blink = Math.sin(clamp(this.blinkT / 0.14) * Math.PI);
      if (this.blinkT > 0.14) { this.blinkT = -1; this.blinkAt = t + (this.random.next() < 0.2 ? 0.15 : this.random.range(1.6, 4.5)); }
    }
    const happy = wn.cheer * 0.95;
    const closed = clamp(wn.sleep + wn.curl + happy);
    const eyeY = clamp(1 - 0.92 * blink - closed * 1.05, 0.03, 1);
    const lidS = Math.max(1e-4, smoothstep(0.35, 0.85, closed));
    const happyFrac = closed > 0.01 ? happy / closed : 0;
    for (const [side, sign] of [['L', 1], ['R', -1]] as const) {
      F.rot(ix[`eye${side}`], 0, sign * 0.42, 0);
      const gone = Math.max(1e-3, 1 - smoothstep(0.55, 0.9, closed));
      F.scale(ix[`eye${side}`], gone, eyeY * gone, gone);
      F.rot(ix[`lid${side}`], 0, sign * 0.42, Math.PI * (1 - happyFrac));
      F.scale(ix[`lid${side}`], lidS, lidS, lidS);
    }
    const chew = Math.max(0, Math.sin(t * 9)) * smoothstep(-0.2, 0.4, Math.sin(t * 0.8 + 1));
    const open = Math.max(bleat, 0.85 * wn.cheer, 0.45 * wn.graze * chew, 0.2 * wn.float);
    F.scale(ix.mouth, 1 + 0.25 * open, 0.3 + 1.7 * open, 1);

    // --- bow ---------------------------------------------------------------------
    const pop = this.spring('bowPop', this.bow > 0.5 ? 1 : 0, 170, 9);
    this.bowScale = Math.max(1e-4, pop);
    F.scale(ix.bow, this.bowScale, this.bowScale, this.bowScale);
    F.rot(ix.bow, 0, 0, 0.08 * Math.sin(t * 2.3) * (0.3 + wn.float));

    // --- ground contact ----------------------------------------------------------
    const rig = this.build.rig;
    rig.apply(F);
    let lowest = Infinity;
    for (const [name] of LEGS) {
      const e = rig.bones[ix[`hoof${name}`]].world.elements;
      lowest = Math.min(lowest, e[13] - 0.034 * e[5]);
    }
    const te = rig.bones[ix.trunk].world.elements;
    lowest = Math.min(lowest, te[13] - 0.175 * te[5]);
    const plant = clamp(1 - wn.float - wn.hop * this.hopAir - wn.cheer);
    const shift = clamp(-lowest, -0.25 * S, 0.25 * S) * plant / S;
    F.addPos(ix.body, 0, shift + lift, 0);
    rig.apply(F);
  }

  private legs(g: Pose, fn: (name: LegName, sign: number, isFront: boolean) => void): void {
    for (const [name] of LEGS) fn(name, name[1] === 'L' ? 1 : -1, front(name));
  }

  /** Lying in a tight round ball: legs folded away, head pulled into the wool. */
  private curled(g: Pose, t: number): void {
    const ix = this.ix;
    g.addPos(ix.trunk, 0, -0.15, 0);
    const b = Math.sin(t * 1.1 + this.offset);
    g.scale(ix.trunk, 1.07 + 0.008 * b, 1.06 + 0.014 * b, 0.86);
    g.rot(ix.trunk, 0.04, 0, 0);
    this.legs(g, (name, sign, isFront) => {
      g.rot(ix[`leg${name}`], isFront ? 1.45 : -1.45, 0, sign * 0.1);
      g.rot(ix[`shin${name}`], isFront ? -2.3 : 2.3, 0, 0);
      g.scale(ix[`leg${name}`], 0.75, 0.75, 0.75);
    });
    g.rot(ix.tail, 0.4, 0, 0);
    g.scale(ix.tail, 0.75, 0.75, 0.75);
  }

  private layer(g: Pose, mode: SheepMode, t: number): void {
    const ix = this.ix;
    switch (mode) {
      case 'graze': {
        g.addRot(ix.trunk, 0.12, 0, 0);
        this.legs(g, name => g.addRot(ix[`leg${name}`], -0.12, 0, 0));
        const chew = Math.max(0, Math.sin(t * 9)) * smoothstep(-0.2, 0.4, Math.sin(t * 0.8 + 1));
        g.rot(ix.neck, 1.2 + 0.04 * Math.sin(t * 0.6), 0.15 * Math.sin(t * 0.35 + this.offset), 0);
        g.rot(ix.head, 0.4 + 0.07 * chew, 0, 0.06 * Math.sin(t * 0.7));
        break;
      }
      case 'sleep': {
        g.addPos(ix.trunk, 0, -0.15, 0);
        const b = Math.sin(t * 1.25 + this.offset);
        g.scale(ix.trunk, 1.04 + 0.012 * b, 0.95 + 0.035 * b, 1.0);
        this.legs(g, (name, sign, isFront) => {
          if (isFront) { g.rot(ix[`leg${name}`], -1.15, 0, sign * 0.12); g.rot(ix[`shin${name}`], 2.0, 0, 0); g.rot(ix[`hoof${name}`], 0.3, 0, 0); }
          else { g.rot(ix[`leg${name}`], -1.25, 0, sign * 0.25); g.rot(ix[`shin${name}`], 2.3, 0, 0); }
        });
        g.rot(ix.neck, 0.3, 0.3, 0.05);
        g.rot(ix.head, -0.05 + 0.03 * b, 0.25, 0.55);
        g.rot(ix.tail, 0.2, 0, 0);
        break;
      }
      case 'hop': {
        const u = this.hopU;
        const crouch = smoothstep(0, 0.13, u) * (1 - smoothstep(0.13, 0.24, u));
        const air = smoothstep(0.16, 0.32, u) * (1 - smoothstep(0.74, 0.88, u));
        const land = smoothstep(0.8, 0.9, u) * (1 - smoothstep(0.9, 1, u));
        const stretch = smoothstep(0.15, 0.24, u) * (1 - smoothstep(0.26, 0.5, u));
        this.hopAir = air;
        const squash = Math.max(crouch, land);
        const sxz = 1 + 0.14 * squash - 0.06 * stretch;
        g.scale(ix.body, sxz, 1 - 0.2 * squash + 0.14 * stretch, sxz);
        this.legs(g, (name, sign, isFront) => {
          g.addRot(ix[`leg${name}`], (isFront ? -0.75 : 0.75) * air, 0, sign * 0.22 * squash);
          g.addRot(ix[`shin${name}`], (isFront ? 1.5 : -1.2) * air, 0, 0);
          g.addRot(ix[`hoof${name}`], (isFront ? -0.3 : 0.6) * air, 0, 0);
        });
        g.addRot(ix.trunk, -0.12 * stretch + 0.08 * land, 0, 0);
        g.addRot(ix.neck, -0.25 * air + 0.2 * crouch + 0.15 * land, 0, 0);
        g.addRot(ix.head, -0.1 * air, 0, 0);
        g.rot(ix.tail, -0.9 * air - 0.35, 0, 0);
        break;
      }
      case 'float': {
        const pf = t * 5.2;
        this.legs(g, (name, sign, isFront) => {
          const off = (isFront ? 0 : Math.PI * 0.5) + (sign > 0 ? 0 : Math.PI);
          g.rot(ix[`leg${name}`], 0.28 * Math.sin(pf + off), 0, sign * 0.1);
          g.rot(ix[`shin${name}`], 0.25 + 0.3 * Math.max(0, Math.cos(pf + off)), 0, 0);
          g.rot(ix[`hoof${name}`], 0.35, 0, 0);
        });
        g.addRot(ix.trunk, 0.07 * Math.sin(t * 1.1), 0.12 * Math.sin(t * 0.6), 0.1 * Math.sin(t * 1.4 + 1));
        g.addRot(ix.neck, -0.22 + 0.06 * Math.sin(t * 0.9), 0.4 * Math.sin(t * 0.5 + this.offset), 0);
        g.addRot(ix.head, -0.08, 0, 0.12 * Math.sin(t * 0.8));
        break;
      }
      case 'curl': {
        this.curled(g, t);
        g.addPos(ix.neck, 0, -0.085, -0.165);
        g.rot(ix.neck, 1.0, 0, 0);
        g.rot(ix.head, 0.6, 0, 0);
        g.scale(ix.head, HEAD * 0.86, HEAD * 0.86, HEAD * 0.86);
        break;
      }
      case 'peek': {
        this.curled(g, t);
        // head up out of the wool, scanning left and right with little holds
        const scan = smoothstep(-0.55, 0.55, Math.sin(t * 0.9 + this.offset)) * 2 - 1;
        const bob = Math.max(0, Math.sin(t * 2.6)) ** 4;
        g.addPos(ix.neck, 0, -0.01 + 0.012 * bob, -0.05);
        g.rot(ix.neck, -0.12, 0.55 * scan, 0);
        g.rot(ix.head, 0.08, 0.35 * scan, -0.12 * scan);
        break;
      }
      case 'cheer': {
        const bounce = Math.abs(Math.sin(t * 6.5));
        const low = Math.pow(1 - bounce, 4);
        g.scale(ix.body, 1 + 0.1 * low, 1 - 0.14 * low + 0.05 * bounce, 1 + 0.1 * low);
        this.legs(g, (name, sign, isFront) => {
          g.addRot(ix[`leg${name}`], (isFront ? -0.6 : 0.5) * bounce, 0, sign * 0.12 * bounce);
          g.addRot(ix[`shin${name}`], (isFront ? 1.0 : -0.6) * bounce, 0, 0);
        });
        g.addRot(ix.neck, -0.3 - 0.08 * bounce, 0, 0);
        g.addRot(ix.head, -0.12, 0, 0.16 * Math.sin(t * 3.25));
        g.addRot(ix.trunk, -0.06 * bounce, 0, 0.06 * Math.sin(t * 3.25));
        break;
      }
      default: break;
    }
  }

  private updateLook(look: Vector3 | null, dt: number): void {
    const S = this.S, wn = this.wn;
    let want = 0, yaw = 0, pitch = 0;
    if (look) {
      const dx = look.x, dy = look.y - 0.39 * S, dz = look.z - 0.25 * S;
      const horizontal = Math.hypot(dx, dz);
      if (horizontal > 0.03) {
        const a = Math.atan2(dx, dz);
        yaw = clamp(a, -1.15, 1.15);
        pitch = clamp(-Math.atan2(dy, horizontal), -0.7, 0.5);
        want = 1 - smoothstep(1.6, 2.3, Math.abs(a));
      }
    }
    const allowed = clamp(1 - wn.sleep - wn.curl - 0.6 * wn.graze - 0.5 * wn.hop - 0.5 * wn.peek);
    this.lookW = damp(this.lookW, want * allowed, 5, dt);
    if (this.t > this.glanceAt) {
      const settle = this.random.next() < 0.35;
      this.glanceYaw = settle ? 0 : this.random.range(-0.6, 0.6);
      this.glancePitch = settle ? 0 : this.random.range(-0.15, 0.1);
      this.glanceAt = this.t + this.random.range(1.4, 4.5);
    }
    const idle = (1 - this.lookW) * (1 - smoothstep(0.04, 0.3, this.move)) * clamp(wn.stand + wn.float * 0.5);
    this.lookYaw = damp(this.lookYaw, this.lookW * yaw + idle * this.glanceYaw, 7, dt);
    this.lookPitch = damp(this.lookPitch, this.lookW * pitch + idle * this.glancePitch, 7, dt);
  }
}

// ---------------------------------------------------------------------------

function seedUnit(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) || 0.5;
}

export function createSheep(options: { wool: string; face?: string; seed: number; scale?: number }): SheepCharacter {
  const S = options.scale ?? 1;
  const unit = seedUnit(options.seed);
  const build = buildSheep(options.wool, options.face ?? '#4a4458', unit);
  const animator = new SheepAnimator(build, S, unit);
  const group = new Group();
  group.name = 'Sheep';
  for (const skin of build.meshes) {
    skin.mesh.geometry.boundingSphere!.center.multiplyScalar(S);
    skin.mesh.geometry.boundingSphere!.radius *= S;
    group.add(skin.mesh);
  }
  const anchor = (name: string, bone: string, at: [number, number, number]) => {
    const object = new Object3D();
    object.name = name;
    object.matrixAutoUpdate = false;
    group.add(object);
    const offset = new Matrix4().makeTranslation(at[0], at[1], at[2]);
    const b = build.rig.bone(bone);
    return { object, sync: () => { object.matrix.multiplyMatrices(b.world, offset); object.matrixWorldNeedsUpdate = true; } };
  };
  const bowAnchor = anchor('bow', 'bow', [0, 0, 0.02]);
  const headAnchor = anchor('head', 'head', [0, 0.01, 0]);
  // the bow anchor stays valid while the bow is hidden (its bone is scaled to ~0)
  const bowBone = build.rig.bone('bow');
  const bowOffset = new Matrix4();
  const bowSync = () => {
    bowOffset.makeTranslation(bowBone.pos.x, bowBone.pos.y, bowBone.pos.z + 0.02);
    bowAnchor.object.matrix.multiplyMatrices(bowBone.parent!.world, bowOffset);
    bowAnchor.object.matrixWorldNeedsUpdate = true;
  };
  let first = true;
  const sheep: SheepCharacter = {
    group,
    height: 0.56 * S,
    attachments: { bow: bowAnchor.object, head: headAnchor.object },
    update(pose: SheepPose) {
      if (first) { animator.snap(pose); first = false; }
      animator.update(pose);
      for (const skin of build.meshes) skin.update();
      bowSync();
      headAnchor.sync();
      if (build.bowMesh) build.bowMesh.mesh.visible = animator.bowScale > 0.01;
    },
    setBowColor(color: string) {
      (build.bowMaterial.uniforms.uColor.value as Color).set(color);
    },
    stats() {
      let triangles = 0, drawCalls = 0;
      for (const skin of build.meshes) { if (!skin.mesh.visible) continue; triangles += skin.triangleCount; drawCalls++; }
      return { triangles, drawCalls };
    },
    dispose() {
      for (const skin of build.meshes) skin.dispose();
      build.bowMaterial.dispose();
    },
  };
  sheep.setBowColor('#e8505b');
  sheep.update({ dt: 0, moving: 0, mode: 'stand' });
  first = true;
  return sheep;
}
