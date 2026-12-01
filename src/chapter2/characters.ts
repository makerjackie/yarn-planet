import { Group, Matrix4, Object3D, Vector3 } from 'three';
import type { Character, CharacterPose } from '../contracts';
import * as P from '../character/parts';
import type { Bone } from '../character/skin';
import { buildHumanoid, shade, skullShell, torsoRing, torsoSection, type Ctx, type HumanoidId, type HumanoidSpec } from '../character/humanoid';
import { HumanoidAnimator, clamp, lerp, type GestureFn } from '../character/animator';
import { both, hangingProp } from '../character/cast/common';
import { characterMaterials } from '../character/materials';

/** Chapter 2 cast (Tuft Planet): Nell the shepherd girl, grandpa Fennel the
 * spinner and Mira the knitter-aviator. Plain HumanoidSpecs for the shared
 * humanoid rig, plus a spec-driven twin of createCharacter(). Residents use the
 * normal body material (paper until a revival wave reaches them). */

const THREAD = ['#ffcf4a', '#4fb3e8', '#ff8a5c', '#e8505b', '#8fd16a'] as const;

/** Point on a shell `grow` units outside the head ellipsoid, at head-local height
 * `y` (relative to the skull center) and azimuth `theta` (0 = face, +X = left). */
function shellPoint(c: Ctx, theta: number, y: number, grow: number): [number, number, number] {
  const { head } = c;
  const a = Math.acos(clamp(y / (head.ry + grow), -1, 1));
  const s = Math.sin(a);
  return [s * Math.sin(theta) * (head.rx + grow), head.cy + y, s * Math.cos(theta) * (head.rz + grow)];
}

/** Like humanoid's skullShell, but the open edge may sit below the skull's
 * equator (`cutY` < 0): hoods and back hair that wrap down to the nape. */
function shell(c: Ctx, colorOf: (y: number) => string, o: { grow: number; cutY: number; seg?: number; rings?: number; arc?: readonly [number, number]; bone?: string | Bone }): void {
  const { head } = c;
  const R = head.ry + o.grow;
  const rings = o.rings ?? 9;
  const cut = Math.acos(clamp(o.cutY / R, -1, 1));
  const profile: P.ProfilePoint[] = [];
  for (let k = 0; k <= rings; k++) {
    const a = (k / rings) * cut;
    const y = Math.cos(a) * R;
    profile.push({ r: Math.sin(a), y, color: colorOf(y) });
  }
  c.part(o.bone ?? 'head', P.lathe(profile, o.seg ?? 18, head.rx + o.grow, head.rz + o.grow, o.arc), '#ffffff', { at: [0, head.cy, 0] });
}

/** Half-width ratio z/x of the torso cross-section (for lathes that hug it). */
function torsoRatio(spec: HumanoidSpec): number {
  return ((spec.torso?.d ?? 1) * 0.82) / (spec.torso?.w ?? 1);
}

// ---------------------------------------------------------------------------
// Nell / 奈尔: young shepherd girl. Cream wool hood with floppy sheep ears,
// teal pinafore over a mustard shirt, brown boots, a wooden crook.

const NL = {
  skin: '#f6cdb0', hood: '#f8f0e0', hoodShade: '#eadfca', earIn: '#f5b0b8', hair: '#9a5a34',
  shirt: '#e9ad3a', dress: '#2f9c97', dressDark: '#217873', sock: '#f2e8da', boot: '#8d5532', bootCuff: '#b07448',
  wood: '#b98252', woodDark: '#8a5a34', ribbon: '#e8505b', cheek: '#f49090',
};

function nellDecorate(c: Ctx): void {
  const { head, spec } = c;
  // hair: fringe peeking under the hood, two locks framing the face
  skullShell(c, () => NL.hair, { grow: 0.014, cutY: 0.055, seg: 18 });
  both(sign => c.part('head', P.ellipsoid(0.042, 0.08, 0.04, 8, 6), NL.hair, { at: [sign * 0.195, head.cy - 0.06, 0.13], rot: [0.15, sign * 0.7, sign * 0.12] }));
  // rosy cheeks (bigger than the default blush)
  both(sign => {
    const p = c.headPoint(sign * 0.15, head.cy - 0.062, 0.003);
    c.part('head', P.disc(0.046, 12), NL.cheek, { at: p.at, rot: p.rot, scale: [1, 0.72, 1] });
  });

  // wool hood: crown cap + back/side shell open at the face, bobbled rim
  const g = 0.046;
  const hood = c.bone('hood', 'head', [0, 0, 0], 'YXZ');
  skullShell(c, () => NL.hood, { grow: g + 0.006, cutY: 0.095, seg: 18, bone: hood });
  const open = 0.78;
  shell(c, y => (y < -0.12 ? NL.hoodShade : NL.hood), { grow: g, cutY: -0.25, seg: 18, rings: 10, arc: [open, Math.PI * 2 - open * 2], bone: hood });
  // big cloud puffs framing the face: she looks like a little lamb
  const puffs: [number, number, number][] = [[0, 0.105, 0.072], [0.34, 0.1, 0.066], [-0.34, 0.1, 0.066], [open, 0.03, 0.064], [-open, 0.03, 0.064], [open, -0.07, 0.06], [-open, -0.07, 0.06], [open * 0.98, -0.165, 0.056], [-open * 0.98, -0.165, 0.056]];
  puffs.forEach(([th, y, r], k) => {
    c.part(hood, P.ellipsoid(r, r * 0.92, r * 0.85, 9, 6), k % 3 === 1 ? NL.hoodShade : NL.hood, { at: shellPoint(c, th, y, g + 0.004), rot: [0, th, 0] });
  });
  // woolly curls on top (an echo of the sheep tufts)
  for (const [x, y, z, r] of [[0, 0.225, 0.02, 0.064], [0.085, 0.205, -0.02, 0.056], [-0.085, 0.205, -0.02, 0.056], [0, 0.2, -0.12, 0.06]] as const) {
    c.part(hood, P.ellipsoid(r, r * 0.9, r, 9, 6), NL.hood, { at: [x, head.cy + y + 0.02, z] });
  }
  // floppy sheep ears on the hood
  both((sign, side) => {
    const ear = c.bone(`hear${side}`, hood, shellPoint(c, sign * 1.3, 0.1, g - 0.01), 'XZY');
    const leaf = (k: number): P.ProfilePoint[] => [{ r: 0, y: 0.01 }, { r: 0.045 * k, y: -0.03 }, { r: 0.05 * k, y: -0.08 }, { r: 0.03 * k, y: -0.13 }, { r: 0, y: -0.15 * k }];
    c.part(ear, P.lathe(leaf(1), 9), NL.hood, { scale: [1, 1, 0.42] });
    c.part(ear, P.lathe(leaf(0.72), 8), NL.earIn, { at: [0, -0.012, 0.013], scale: [1, 1, 0.2] });
  });
  // cowl where the hood meets the shoulders
  c.part('torso', P.torus(0.13, 0.05, 16, 6), NL.hood, { at: [0, 0.305, 0.0], rot: [Math.PI / 2, 0, 0], scale: [1.08, 0.94, 1] });

  // puffed sleeves + cuffs
  both((_, side) => {
    c.part(`arm${side}`, P.ellipsoid(0.072, 0.07, 0.072, 9, 6), NL.shirt, { at: [0, -0.025, 0] });
    c.part(`fore${side}`, P.band(0.052, 0.03, 10), NL.sock, { at: [0, -0.085, 0] });
    c.part(`shin${side}`, P.band(0.069, 0.032, 10), NL.bootCuff, { at: [0, -0.012, 0] });
  });

  // pinafore: bodice + flared skirt, bib with a little cloud, straps
  const ratio = torsoRatio(spec);
  const sx = (y: number) => torsoSection(spec, y)[0];
  const base = sx(-0.03);
  c.part('torso', P.lathe([
    { r: sx(0.165) - 0.014, y: 0.165 }, { r: sx(0.165) + 0.008, y: 0.165 }, { r: sx(0.1) + 0.009, y: 0.1 }, { r: sx(0.02) + 0.01, y: 0.02 },
    { r: base + 0.012, y: -0.03 }, { r: base * 1.18 + 0.01, y: -0.09 }, { r: base * 1.34 + 0.01, y: -0.155 }, { r: base * 1.34 + 0.01, y: -0.165 },
    { r: base * 1.04, y: -0.165 }, { r: base * 0.85, y: -0.09 },
  ], 20, 1, ratio), NL.dress);
  c.part('torso', P.torus(base * 1.34 + 0.01, 0.012, 22, 4), NL.dressDark, { at: [0, -0.158, 0], rot: [Math.PI / 2, 0, 0], scale: [1, ratio, 1] });
  const zb = torsoSection(spec, 0.215)[1];
  c.part('torso', P.box(0.15, 0.12, 0.016), NL.dress, { at: [0, 0.215, zb + 0.004], rot: [-0.12, 0, 0] });
  for (const [x, y, r] of [[-0.022, 0.205, 0.022], [0.004, 0.218, 0.027], [0.03, 0.206, 0.021]] as const) {
    c.part('torso', P.disc(r, 10), NL.hood, { at: [x, y, zb + 0.014], rot: [-0.12, 0, 0] });
  }
  both(sign => {
    c.part('torso', P.box(0.035, 0.012, 0.25), NL.dress, { at: [sign * 0.09, 0.3, -0.01], rot: [0, 0, sign * 0.18] });
    c.part('torso', P.ellipsoid(0.014, 0.014, 0.008, 6, 4), NL.hood, { at: [sign * 0.058, 0.262, zb + 0.004] });
  });
  const zp = torsoSection(spec, -0.03)[1];
  c.part('torso', P.box(0.075, 0.055, 0.012), NL.dressDark, { at: [0.08, -0.07, zp * 1.15 + 0.016], rot: [-0.25, 0.4, 0] });

  // wooden crook held upright in the right hand
  const crook = hangingProp(c, 'crook', 'handR', [0, -0.035, 0.012], () => [c.state.crookX ?? 0, c.state.crookZ ?? 0]);
  c.part(crook, P.cylinder(0.016, 0.019, 1.08, 7), NL.wood, { at: [0, 0.21, 0] });
  c.part(crook, P.torus(0.072, 0.018, 12, 5, Math.PI * 1.25), NL.wood, { at: [-0.072, 0.75, 0] });
  c.part(crook, P.ellipsoid(0.023, 0.023, 0.023, 6, 4), NL.woodDark, { at: [-0.072 - 0.072 * Math.SQRT1_2, 0.75 - 0.072 * Math.SQRT1_2, 0] });
  c.part(crook, P.band(0.022, 0.09, 8), NL.woodDark, { at: [0, 0.01, 0] });
  c.part(crook, P.ellipsoid(0.038, 0.022, 0.014, 7, 4), NL.ribbon, { at: [0.035, 0.66, 0], rot: [0, 0, 0.45] });
  c.part(crook, P.ellipsoid(0.038, 0.022, 0.014, 7, 4), NL.ribbon, { at: [-0.035, 0.66, 0], rot: [0, 0, -0.45] });
  c.part(crook, P.box(0.016, 0.07, 0.008), NL.ribbon, { at: [0.012, 0.62, 0.01], rot: [0, 0, 0.25] });

  c.attach('head', 'head', [0, head.cy, 0]);
  c.attach('hand', 'handR', [0, -0.05, 0.05]);
}

/** Calling the flock: the crook waves overhead, the other hand cupped at her mouth. */
const nellWork: GestureFn = (g, a) => {
  const t = a.t, s = Math.sin(t * 5.2);
  a.arm(g, 'R', 0.45, 2.25 + 0.18 * s, 0.1, 0.4, 0.25 * s);
  a.arm(g, 'L', 1.45, 0.35, -0.55, 2.25);
  g.addRot(a.ix.torso, -0.1, -0.12, 0.05 * s);
  g.addRot(a.ix.head, -0.2, 0.12, 0.04);
  g.addPos(a.ix.body, 0, 0.014 * Math.abs(Math.sin(t * 5.2)), 0);
};

export const NELL: HumanoidSpec = {
  id: 'nell' as HumanoidId, scale: 0.82, headScale: 1.06, top: 1.18, seat: 0.14, reach: 0.12,
  skin: NL.skin, shirt: NL.shirt, pants: NL.sock, shoes: NL.boot, shinColor: NL.boot, sleeve: NL.shirt, hem: -0.5,
  torso: { w: 0.95, d: 0.95 }, arm: 0.92, leg: 0.95, blush: null, eye: 1.12,
  gait: { freq: 1.18, swing: 1, bob: 1.15 },
  decorate: nellDecorate,
  gestures: { work: nellWork },
  animate(F, a) {
    const ix = a.ix;
    const busy = Math.max(a.w.wave, a.w.cheer, a.w.work, a.w.shrug, a.w.sit, a.w.lean);
    // hold the crook a little in front (yields to arm gestures)
    const hold = (1 - busy) * (1 - 0.5 * a.air);
    F.mixRot(ix.armR, -0.4, 0, -0.17, hold);
    F.mixRot(ix.foreR, -0.95, 0, 0, hold);
    F.addRot(ix.armR, 0.16 * Math.sin(a.phase) * a.walkW * hold, 0, 0);
    // crook: swings with the step, waves while calling, rests on the shoulder when sitting
    const waveS = Math.sin(a.t * 5.2);
    const tx = -0.05 - 0.14 * Math.sin(a.phase) * a.walkW - 0.03 * a.accel + a.w.sit * -0.4 + a.w.lean * 0.25;
    const tz = a.w.work * (-0.25 + 0.55 * waveS) + a.w.wave * 0.3 * Math.sin(a.t * 10.5) - a.w.cheer * 0.2 + a.w.sit * 0.22 + 0.03 * Math.sin(a.t * 0.8);
    a.state.crookX = a.spring('crookX', tx, 70, 8);
    a.state.crookZ = a.spring('crookZ', tz, 70, 8);
    // floppy hood ears
    for (const side of ['L', 'R'] as const) {
      const sign = side === 'L' ? 1 : -1;
      const lag = a.spring(`hear${side}`, -0.32 * a.bobVel - 0.03 * a.accel + 0.25 * a.w.cheer * Math.sin(a.t * 14.4), 55, 4);
      F.rot(ix[`hear${side}`], -0.15 + 0.4 * lag, 0, sign * (0.95 + lag + 0.05 * Math.sin(a.t * 1.7 + sign)));
    }
  },
};

// ---------------------------------------------------------------------------
// Fennel / 茴香爷爷: old spinner. Round belly, striped mustard sweater with
// rolled sleeves, flat cap, small round spectacles, big white walrus mustache.

const FN = {
  skin: '#eebd98', sweater: '#d99a2c', sweaterDark: '#b67c1c', teal: '#2f9a8f', red: '#d9534f', cream: '#f6ead2',
  cap: '#6f7d5f', capDark: '#56634a', white: '#f7f3ea', pants: '#6e5643', shoes: '#3f2e25', yarn: '#4fb3e8',
};

function fennelDecorate(c: Ctx): void {
  const { head, spec } = c;
  // white hair tufts around the ears and the back of the neck
  shell(c, () => FN.white, { grow: 0.012, cutY: -0.03, seg: 18, arc: [1.45, Math.PI * 2 - 2.9] });
  both(sign => c.part('head', P.ellipsoid(0.034, 0.055, 0.055, 8, 6), FN.white, { at: [sign * (head.rx - 0.002), head.cy + 0.035, -0.035] }));

  // flat cap: snug band, puffy crown sloping forward, short brim, button
  const cap = c.bone('cap', 'head', [0, 0, 0], 'YXZ');
  skullShell(c, () => FN.cap, { grow: 0.024, cutY: 0.1, seg: 18, bone: cap });
  c.part(cap, P.ellipsoid(head.rx + 0.04, 0.09, head.rz + 0.06, 16, 7), FN.cap, { at: [0, head.cy + head.ry - 0.04, 0.03], rot: [0.2, 0, 0] });
  c.part(cap, P.torus(0.06, 0.012, 12, 4), FN.capDark, { at: [0, head.cy + head.ry + 0.035, 0.0], rot: [Math.PI / 2 + 0.2, 0, 0], scale: [2.6, 2.4, 1] });
  c.part(cap, P.ellipsoid(0.17, 0.02, 0.11, 14, 4), FN.capDark, { at: [0, head.cy + 0.13, head.rz - 0.0], rot: [0.28, 0, 0] });
  c.part(cap, P.ellipsoid(0.022, 0.014, 0.022, 6, 4), FN.capDark, { at: [0, head.cy + head.ry + 0.05, 0.0] });

  // small round spectacles perched on the nose (ink)
  for (const sign of [1, -1]) {
    const eye = c.headPoint(sign * 0.094, head.cy + 0.01, 0.018);
    c.ink('head', P.torus(0.045, 0.0068, 16, 4), { at: eye.at, rot: eye.rot });
    c.ink('head', P.box(0.011, 0.011, 0.15), { at: [sign * (head.rx - 0.004), head.cy + 0.015, 0.04] });
  }
  const bridge = c.headPoint(0, head.cy + 0.01, 0.024);
  c.ink('head', P.box(0.045, 0.01, 0.01), { at: bridge.at, rot: bridge.rot });

  // big walrus mustache (its own bone so it bounces when he talks)
  const sp = c.headPoint(0, head.cy - 0.06, 0.0);
  const stache = c.bone('stache', 'head', sp.at, 'XZY');
  c.part(stache, P.ellipsoid(0.04, 0.032, 0.04, 9, 6), FN.white, { at: [0, 0.006, 0.018] });
  both(sign => {
    c.part(stache, P.ellipsoid(0.07, 0.036, 0.042, 10, 6), FN.white, { at: [sign * 0.05, -0.01, 0.008], rot: [0, sign * 0.4, sign * -0.42] });
    c.part(stache, P.ellipsoid(0.03, 0.05, 0.034, 8, 6), FN.white, { at: [sign * 0.098, -0.045, -0.012], rot: [0, sign * 0.5, sign * -0.2] });
  });

  // sweater: roll neck, stripes, ribbed hem, rolled sleeves
  c.part('torso', P.torus(0.12, 0.034, 16, 6), FN.sweaterDark, { at: [0, 0.3, 0.0], rot: [Math.PI / 2, 0, 0], scale: [1.08, 0.94, 1] });
  torsoRing(c, 0.215, 0.026, FN.teal, 0.006);
  torsoRing(c, 0.18, 0.018, FN.cream, 0.006);
  torsoRing(c, 0.145, 0.026, FN.red, 0.006);
  torsoRing(c, 0.11, 0.018, FN.cream, 0.006);
  torsoRing(c, -0.07, 0.04, FN.sweaterDark, 0.008);
  both((_, side) => {
    c.part(`arm${side}`, P.band(0.06, 0.024, 10), FN.teal, { at: [0, -0.03, 0] });
    c.part(`fore${side}`, P.torus(0.054, 0.022, 12, 5), FN.sweaterDark, { at: [0, -0.012, 0], rot: [Math.PI / 2, 0, 0] });
  });
  // belly pocket with a ball of yarn poking out
  const zf = torsoSection(spec, 0.0)[1];
  c.part('torso', P.box(0.1, 0.075, 0.016), FN.sweaterDark, { at: [0.05, -0.005, zf + 0.008], rot: [-0.2, 0.25, 0] });
  c.part('torso', P.ellipsoid(0.04, 0.04, 0.04, 8, 6), FN.yarn, { at: [0.06, 0.04, zf - 0.005] });
  c.part('torso', P.torus(0.04, 0.005, 10, 3), shade(FN.yarn, 0.75), { at: [0.06, 0.04, zf - 0.005], rot: [0.6, 0.3, 0] });

  c.attach('head', 'head', [0, head.cy, 0]);
  c.attach('hand', 'handR', [0, -0.05, 0]);
}

/** Cranking the big spinning wheel: both hands on the handle, rocking with it. */
const fennelWork: GestureFn = (g, a) => {
  const t = a.t * 4.0, s = Math.sin(t), co = Math.cos(t);
  a.arm(g, 'R', 1.0 + 0.32 * s, 0.22, 0.05, 1.0 - 0.45 * co);
  a.arm(g, 'L', 0.95 + 0.3 * s, 0.26, 0.05, 1.05 - 0.4 * co);
  g.addRot(a.ix.torso, 0.14 + 0.07 * s, 0.05 * co, 0);
  g.addRot(a.ix.head, 0.06 - 0.04 * s, 0, 0.03 * co);
  for (const side of ['L', 'R'] as const) a.leg(g, side, 0.08, 0.16, 0.04);
  g.addPos(a.ix.body, 0, -0.012 + 0.008 * s, 0);
};

export const FENNEL: HumanoidSpec = {
  id: 'fennel' as HumanoidId, scale: 1.0, top: 1.1,
  skin: FN.skin, shirt: FN.sweater, pants: FN.pants, shoes: FN.shoes, sleeve: FN.sweater, forearm: 'skin', hem: -0.5,
  torso: { w: 1.32, d: 1.24, belly: 0.045 }, arm: 1.1, leg: 0.92,
  noseScale: 1.6, skinShade: '#e8968a', browColor: FN.white, browSize: 1.7, blush: '#ef9488',
  gait: { freq: 0.82, swing: 0.75, bob: 0.85 },
  decorate: fennelDecorate,
  gestures: { work: fennelWork },
  animate(F, a) {
    const talking = !!a.input.talking || a.w.talk > 0.3;
    const chat = talking ? 0.07 * Math.max(0, Math.sin(a.t * 12.5 + 1.8 * Math.sin(a.t * 4.3))) : 0;
    const flop = a.spring('stache', -0.15 * a.bobVel - 0.02 * a.accel, 70, 6);
    F.rot(a.ix.stache, -chat + flop, 0, 0);
    F.pos(a.ix.stache, 0, chat * 0.08, 0);
  },
};

// ---------------------------------------------------------------------------
// Mira / 米拉: knitter-aviator. Leather flight cap with goggles pushed up,
// plum coat, and a long scarf in the five thread colors trailing behind her.

const MR = {
  skin: '#e9b48f', hair: '#b4492c', leather: '#8b5a3c', leatherDark: '#6a4128', fleece: '#f4e6cc',
  brass: '#e0ac46', lens: '#9fdcf0', coat: '#7e3a66', coatDark: '#5f2a4d', pants: '#463d55', boot: '#6b4430',
};
const SCARF_SEGMENTS = 6;
const SCARF_LENGTH = 0.085;

function miraDecorate(c: Ctx): void {
  const { head, spec } = c;
  // auburn bob under the cap
  shell(c, () => MR.hair, { grow: 0.02, cutY: -0.15, seg: 18, arc: [1.25, Math.PI * 2 - 2.5] });
  for (const th of [-2.2, -2.75, 2.75, 2.2]) {
    const at = shellPoint(c, th, -0.14, 0.012);
    c.part('head', P.ellipsoid(0.05, 0.03, 0.04, 7, 4), MR.hair, { at, rot: [0, th, 0] });
  }
  both(sign => c.part('head', P.ellipsoid(0.04, 0.075, 0.05, 8, 6), MR.hair, { at: [sign * (head.rx - 0.03), head.cy - 0.1, -0.06], rot: [0, 0, sign * -0.15] }));

  // leather flight cap with fleece trim and ear flaps
  const g = 0.026;
  skullShell(c, () => MR.leather, { grow: g, cutY: 0.1, seg: 18 });
  const cut = Math.acos(0.1 / (head.ry + g));
  c.part('head', P.torus(Math.sin(cut) * (head.rx + g), 0.02, 22, 6), MR.fleece, { at: [0, head.cy + 0.1, 0], rot: [Math.PI / 2, 0, 0], scale: [1, (head.rz + g) / (head.rx + g), 1] });
  c.part('head', P.torus(head.ry + g + 0.002, 0.009, 16, 4, Math.PI - 0.9), MR.leatherDark, { at: [0, head.cy, -0.0], rot: [0, Math.PI / 2, 0.45], scale: [(head.rz + g) / (head.ry + g), 1, 1] });
  both(sign => {
    c.part('head', P.ellipsoid(0.04, 0.1, 0.085, 8, 6), MR.leather, { at: [sign * (head.rx + 0.006), head.cy - 0.02, -0.01] });
    c.part('head', P.box(0.012, 0.11, 0.022), MR.leatherDark, { at: [sign * (head.rx - 0.01), head.cy - 0.14, 0.02], rot: [0.15, 0, sign * 0.25] });
  });

  // goggles pushed up on the forehead: strap, brass frames, sky-blue lenses
  c.part('head', P.torus(0.262, 0.013, 22, 4), MR.leatherDark, { at: [0, head.cy + 0.085, 0], rot: [Math.PI / 2 - 0.25, 0, 0], scale: [1, (head.rz + g) / (head.rx + g), 1] });
  for (const sign of [1, -1]) {
    const p = c.headPoint(sign * 0.08, head.cy + 0.15, g + 0.012);
    c.part('head', P.cylinder(0.05, 0.054, 0.035, 12), MR.brass, { at: p.at, rot: [p.rot[0] + Math.PI / 2, p.rot[1], 0] });
    const q = c.headPoint(sign * 0.08, head.cy + 0.15, g + 0.031);
    c.part('head', P.disc(0.038, 12), MR.lens, { at: q.at, rot: q.rot });
    const w = c.headPoint(sign * 0.065, head.cy + 0.163, g + 0.032);
    c.part('head', P.disc(0.01, 6), '#ffffff', { at: w.at, rot: w.rot });
  }
  const bridge = c.headPoint(0, head.cy + 0.15, g + 0.018);
  c.part('head', P.box(0.04, 0.016, 0.016), MR.brass, { at: bridge.at, rot: bridge.rot });

  // plum coat: flared skirt, belt, double row of brass buttons, cuffs
  const [rx, rz] = torsoSection(spec, -0.04);
  c.part('torso', P.lathe([
    { r: 0.97, y: -0.03 }, { r: 1.1, y: -0.11 }, { r: 1.24, y: -0.2 }, { r: 1.24, y: -0.21 }, { r: 1.0, y: -0.21 }, { r: 0.8, y: -0.1 },
  ], 20, rx, rz), MR.coat);
  c.part('torso', P.torus(rx * 1.24, 0.013, 22, 4), MR.coatDark, { at: [0, -0.2, 0], rot: [Math.PI / 2, 0, 0], scale: [1, rz / rx, 1] });
  torsoRing(c, -0.01, 0.032, MR.leatherDark, 0.01);
  const zb = torsoSection(spec, -0.01)[1];
  c.part('torso', P.box(0.04, 0.036, 0.012), MR.brass, { at: [0, -0.01, zb + 0.016] });
  for (const y of [0.17, 0.1, 0.04]) {
    const z = torsoSection(spec, y)[1];
    both(sign => c.part('torso', P.ellipsoid(0.014, 0.014, 0.01, 6, 4), MR.brass, { at: [sign * 0.05, y, z + 0.004] }));
  }
  c.part('torso', P.box(0.01, 0.2, 0.01), MR.coatDark, { at: [0.02, 0.1, torsoSection(spec, 0.1)[1] + 0.002] });
  both((_, side) => {
    c.part(`fore${side}`, P.band(0.05, 0.03, 10), MR.coatDark, { at: [0, -0.085, 0] });
    c.part(`shin${side}`, P.band(0.067, 0.03, 10), shade(MR.boot, 1.2), { at: [0, -0.01, 0] });
  });

  // scarf: striped neck wrap, a short front tail and a long trailing end
  const ratio = torsoRatio(spec) * 1.05;
  const wrap: P.ProfilePoint[] = [{ r: 0.11, y: 0.042 }, { r: 0.148, y: 0.046 }, { r: 0.168, y: 0.016 }, { r: 0.168, y: -0.018 }, { r: 0.148, y: -0.046 }, { r: 0.11, y: -0.044 }];
  const pieces = 10;
  for (let k = 0; k < pieces; k++) {
    c.part('torso', P.lathe(wrap, 3, 1, ratio, [(k / pieces) * Math.PI * 2, (Math.PI * 2) / pieces]), THREAD[k % THREAD.length], { at: [0, 0.3, 0] });
  }
  const front = c.bone('scarfF', 'torso', [0.075, 0.285, torsoSection(spec, 0.285)[1] + 0.035], 'XZY');
  for (let k = 0; k < 3; k++) {
    c.part(front, P.box(0.07, 0.05, 0.022), THREAD[(k + 2) % THREAD.length], { at: [0, -0.025 - k * 0.05, 0] });
  }
  for (let k = 0; k < 3; k++) c.part(front, P.box(0.01, 0.03, 0.01), THREAD[3], { at: [-0.022 + k * 0.022, -0.165, 0] });
  let parent = c.bone('sc0', 'torso', [-0.05, 0.29, -torsoSection(spec, 0.29)[1] - 0.04], 'XZY');
  for (let i = 0; i < SCARF_SEGMENTS; i++) {
    if (i > 0) parent = c.bone(`sc${i}`, parent, [0, -SCARF_LENGTH, 0], 'XZY');
    c.part(parent, P.box(0.076, SCARF_LENGTH * 0.5 + 0.002, 0.022), THREAD[(i * 2) % THREAD.length], { at: [0, -SCARF_LENGTH * 0.25, 0] });
    c.part(parent, P.box(0.076, SCARF_LENGTH * 0.5 + 0.002, 0.022), THREAD[(i * 2 + 1) % THREAD.length], { at: [0, -SCARF_LENGTH * 0.75, 0] });
  }
  for (let k = 0; k < 4; k++) c.part(parent, P.box(0.01, 0.035, 0.01), THREAD[(k + 1) % THREAD.length], { at: [-0.03 + k * 0.02, -SCARF_LENGTH - 0.016, 0] });

  c.attach('head', 'head', [0, head.cy, 0]);
  c.attach('hand', 'handR', [0, -0.05, 0]);
}

/** Waving up at the sky (at her balloon), the other fist on her hip. */
const miraWork: GestureFn = (g, a) => {
  const t = a.t, s = Math.sin(t * 6.2);
  a.arm(g, 'R', 2.45, 0.5 + 0.3 * s, 0.0, 0.25 + 0.2 * s, 0.15 * s);
  a.arm(g, 'L', 0.05, 0.6, 0, 0.3, -1.15, 0);
  g.addRot(a.ix.torso, -0.1, 0.1, -0.04);
  g.addRot(a.ix.head, -0.42, 0.12, 0.02);
};

export const MIRA: HumanoidSpec = {
  id: 'mira' as HumanoidId, scale: 1.05, top: 1.16,
  skin: MR.skin, shirt: MR.coat, pants: MR.pants, shoes: MR.boot, shinColor: MR.boot, sleeve: MR.coat, hem: -0.5,
  torso: { w: 0.98, d: 0.98 }, leg: 1.04, blush: '#ee8f86', eye: 1.04,
  gait: { freq: 1.0, swing: 1.05, bob: 1.0 },
  decorate: miraDecorate,
  gestures: { work: miraWork },
  animate(F, a) {
    const ix = a.ix;
    // the scarf end streams behind with speed, flutters, and lags behind jumps
    const speed = a.walkW * (0.55 + 0.45 * Math.min(1, a.move)) + 0.35 * a.runW;
    const lift = a.spring('scarfLift', 0.15 + 0.62 * speed + 0.2 * a.runW + 0.06 * a.accel - 0.12 * a.bobVel + 0.4 * a.air + 0.25 * a.w.cheer, 26, 4.2);
    const side = a.spring('scarfSide', 0.1 * Math.sin(a.phase) * a.walkW, 30, 5);
    const flutter = 0.04 + 0.16 * speed + 0.06 * a.air;
    for (let i = 0; i < SCARF_SEGMENTS; i++) {
      const k = i / (SCARF_SEGMENTS - 1);
      const wave = Math.sin(a.t * (4.5 + 5 * speed) - i * 0.95) * flutter * (0.35 + k);
      const breeze = 0.035 * Math.sin(a.t * 1.3 - i * 0.6);
      const sag = i === 0 ? lift : -0.16 * clamp(lift, 0, 1.3) * (1 - 0.5 * speed);
      F.rot(ix[`sc${i}`], sag + wave + breeze, 0, (i === 0 ? side : side * 0.4) + 0.05 * Math.sin(a.t * 2.1 - i * 0.7) * (0.4 + speed));
    }
    const tail = a.spring('scarfF', -0.08 * a.accel - 0.2 * a.bobVel, 50, 5);
    F.rot(ix.scarfF, -0.18 + tail + 0.03 * Math.sin(a.t * 1.6), 0, 0.05 * Math.sin(a.phase) * a.walkW);
  },
};

// ---------------------------------------------------------------------------

const inverse = new Matrix4();
const lookLocal = new Vector3();

/** Same contract and behaviour as createCharacter() in src/character/index.ts, but for any spec. */
export function createSpecCharacter(spec: HumanoidSpec): Character {
  const group = new Group();
  group.name = `Character:${spec.id}`;
  const build = buildHumanoid(spec, characterMaterials());
  const animator = new HumanoidAnimator(build);
  for (const skin of build.meshes) group.add(skin.mesh);
  const syncs: (() => void)[] = [];
  const attachments: NonNullable<Character['attachments']> = {};
  for (const [name, entry] of Object.entries(build.attachments)) {
    const object = new Object3D();
    object.name = name;
    object.matrixAutoUpdate = false;
    group.add(object);
    syncs.push(() => { object.matrix.multiplyMatrices(entry.bone.world, entry.offset); object.matrixWorldNeedsUpdate = true; });
    (attachments as Record<string, Object3D>)[name] = object;
  }
  const character: Character = {
    group,
    height: build.height,
    attachments,
    update(pose: CharacterPose) {
      let look: Vector3 | null = null;
      if (pose.lookAt) {
        group.updateWorldMatrix(true, false);
        lookLocal.copy(pose.lookAt).applyMatrix4(inverse.copy(group.matrixWorld).invert());
        look = lookLocal;
      }
      animator.update({ dt: pose.dt, input: pose, look });
      for (const skin of build.meshes) skin.update();
      for (const sync of syncs) sync();
      const visibility = group.userData.cameraVisibility as number | undefined;
      if (visibility !== undefined) for (const skin of build.meshes) skin.mesh.visible = visibility > 0.12;
    },
  };
  character.update({ elapsed: 0, dt: 0, moving: 0, airborne: false, verticalSpeed: 0 });
  return character;
}
