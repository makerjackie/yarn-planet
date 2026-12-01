import { Matrix4, Vector3 } from 'three';
import { sphereOrientation, sphereTangent } from '../sphere';
import { FOLD, R2, SHEEP, dir, type SheepDef, type SheepId } from './data';
import { createSheep, type SheepCharacter, type SheepMode } from './sheep';
import type { World2 } from './world';

/** The cloud sheep: wild behaviours per kind, the balloon flight home after a
 * lasso closes around them, and pottering about inside the fold. Sheep never
 * step across yarn lying on the ground (`blocks`), so a half-laid lasso is a
 * fence you can corner a skittish sheep with. */

export type SheepState = 'wild' | 'flying' | 'home';

export interface HerdFrame {
  time: number;
  dt: number;
  player: Vector3;
  sprinting: boolean;
  /** Does stepping from a to b cross the yarn on the ground? */
  blocks(a: Vector3, b: Vector3): boolean;
}

export interface Bleat { id: SheepId; position: Vector3; pitch: number; loud: boolean }

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const arcTo = (a: Vector3, b: Vector3) => Math.acos(clamp(a.dot(b), -1, 1)) * R2;

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}

class Rng {
  constructor(private s: number) {}
  next(): number { this.s = (this.s * 16807 + 0.5) % 2147483647; return (this.s % 100000) / 100000; }
  range(a: number, b: number): number { return a + (b - a) * this.next(); }
}

const tmp = new Vector3();
const tmp2 = new Vector3();
const inverse = new Matrix4();

export class Sheep {
  readonly character: SheepCharacter;
  readonly normal = new Vector3();
  readonly position = new Vector3();
  readonly forward = new Vector3();
  readonly home = new Vector3();
  state: SheepState = 'wild';
  mode: SheepMode = 'stand';
  private speed = 0;
  private lift = 0;
  private hop = -1;
  private hopFrom = new Vector3();
  private hopTo = new Vector3();
  private hopTime = 0;
  private timer = 0;
  private flee = 0;
  private readonly fleeDir = new Vector3();
  private target: Vector3 | null = null;
  private graze = 0;
  private bleatUntil = 0;
  private nextBleat = 0;
  private peekUntil = 0;
  private nextPeek = 0;
  private revealed = false;
  private readonly rng: Rng;
  // flight
  private flight: { from: Vector3; to: Vector3; r0: number; r1: number; start: number; duration: number; height: number } | null = null;
  private landedAt = -10;
  onLanded: (sheep: Sheep) => void = () => {};
  /** Flock members steer to this point (set by the herd). */
  flockTarget: Vector3 | null = null;

  constructor(readonly def: SheepDef, private readonly world: World2, anchor: { position: Vector3; normal: Vector3; forward: Vector3 }) {
    this.rng = new Rng(Math.floor(hash(def.id) * 1e6) + 7);
    this.character = createSheep({ wool: def.wool, face: def.face, seed: hash(def.id), scale: def.scale });
    this.character.group.name = `Sheep:${def.id}`;
    this.home.copy(anchor.normal).normalize();
    this.normal.copy(this.home);
    this.forward.copy(anchor.forward);
    this.mode = def.kind === 'dozy' || def.kind === 'mesa' ? 'sleep' : def.kind === 'rock' ? 'curl' : 'graze';
    this.nextBleat = this.rng.range(2, 8);
    this.place();
  }

  get id(): SheepId { return this.def.id; }
  get group() { return this.character.group; }
  get wild(): boolean { return this.state === 'wild'; }
  /** Head-height point for prompts, compass and sound. */
  get focus(): Vector3 { return this.position.clone().addScaledVector(this.normal, 0.45); }

  private place(): void {
    const radius = this.world.sampleRadius(this.normal);
    this.position.copy(this.normal).multiplyScalar(radius + this.lift);
    this.character.group.position.copy(this.position);
    this.character.group.quaternion.copy(sphereOrientation(this.normal, this.forward));
  }

  private stepToward(direction: Vector3, distance: number, frame: HerdFrame, limit: number): boolean {
    const t = sphereTangent(this.normal, direction);
    const next = this.normal.clone().addScaledVector(t, distance / R2).normalize();
    if (arcTo(next, this.home) > limit && arcTo(next, this.home) > arcTo(this.normal, this.home)) return false;
    const a = this.position, b = next.clone().multiplyScalar(this.world.sampleRadius(next));
    if (frame.blocks(a, b)) return false;
    // steep ground (mesa walls) and props stop a sheep
    if (Math.abs(b.length() - a.length()) > distance * 1.2 + 0.03) return false;
    this.normal.copy(next);
    this.forward.copy(sphereTangent(this.normal, t));
    return true;
  }

  private turnToward(direction: Vector3, dt: number, rate = 8): void {
    const t = sphereTangent(this.normal, direction);
    this.forward.lerp(t, 1 - Math.exp(-dt * rate));
    this.forward.copy(sphereTangent(this.normal, this.forward));
  }

  private away(from: Vector3): Vector3 { return sphereTangent(this.normal, this.position.clone().sub(from)); }

  /** Try to run along `fleeDir`, swerving around yarn; true if moved. */
  private run(frame: HerdFrame, speed: number, limit: number): boolean {
    const distance = speed * frame.dt;
    for (const swerve of [0, 0.7, -0.7, 1.4, -1.4, 2.2, -2.2]) {
      const d = this.fleeDir.clone().applyAxisAngle(this.normal, swerve);
      if (this.stepToward(d, distance, frame, limit)) { if (swerve) this.fleeDir.copy(sphereTangent(this.normal, d)); return true; }
    }
    return false;
  }

  /** Begin the balloon flight to a spot in the fold. */
  capture(time: number, to: Vector3): void {
    if (this.state !== 'wild') return;
    this.state = 'flying';
    const from = this.normal.clone();
    const distance = arcTo(from, to);
    this.flight = {
      from, to: to.clone().normalize(), r0: this.position.length(), r1: this.world.sampleRadius(to.clone().normalize()),
      start: time, duration: Math.min(6.5, 3.4 + distance * 0.11), height: 2.2 + distance * 0.13,
    };
    this.bleatUntil = time + 0.8;
  }

  /** Put the sheep straight into the fold (save restore). */
  settleHome(spot: Vector3): void {
    this.state = 'home';
    this.normal.copy(spot).normalize();
    this.lift = 0;
    this.mode = 'graze';
    this.flight = null;
    this.place();
  }

  update(frame: HerdFrame, bleats: Bleat[], visible: boolean): void {
    const { dt, time } = frame;
    this.timer -= dt;
    let moving = 0;
    let hopPhase: number | undefined;
    const toPlayer = arcTo(this.normal, frame.player.clone().normalize());
    const kind = this.def.kind;

    if (this.state === 'flying' && this.flight) {
      const f = this.flight;
      const u = clamp((time - f.start - 0.7) / f.duration);
      if (time - f.start < 0.7) {
        // tied: a startled hop in place before lifting off
        this.mode = 'cheer';
        this.lift = Math.abs(Math.sin((time - f.start) * 9)) * 0.12;
      } else {
        this.mode = 'float';
        const e = smooth(u);
        const angle = Math.acos(clamp(f.from.dot(f.to), -1, 1));
        if (angle > 1e-4) {
          const s = Math.sin(angle);
          this.normal.copy(f.from).multiplyScalar(Math.sin((1 - e) * angle) / s).addScaledVector(f.to, Math.sin(e * angle) / s).normalize();
          const ahead = f.to.clone().sub(this.normal);
          if (ahead.lengthSq() > 1e-6) this.turnToward(ahead, dt, 3);
        }
        const ground = this.world.sampleRadius(this.normal);
        this.lift = Math.sin(Math.PI * u) * f.height + (f.r0 + (f.r1 - f.r0) * e - ground) * (1 - e) + Math.sin(time * 3) * 0.05 * Math.sin(Math.PI * u);
        if (u >= 1) {
          this.state = 'home';
          this.flight = null;
          this.lift = 0;
          this.landedAt = time;
          this.onLanded(this);
        }
      }
      if (time < this.bleatUntil && this.nextBleat < time) { this.nextBleat = time + 2; bleats.push({ id: this.id, position: this.position.clone(), pitch: 1.15, loud: true }); }
    } else if (this.state === 'home') {
      // potter about the fold
      this.lift = 0;
      if (time - this.landedAt < 1.2) this.mode = 'cheer';
      else {
        const fold = dir(FOLD.lat, FOLD.lon);
        if (!this.target || this.timer <= 0) {
          if (this.rng.next() < 0.45) { this.target = null; this.graze = this.rng.range(2, 5); this.timer = this.graze; }
          else {
            const a = this.rng.range(0, Math.PI * 2), d = Math.sqrt(this.rng.next()) * (FOLD.radius - 0.75);
            const t = sphereTangent(fold);
            const b = new Vector3().crossVectors(fold, t);
            this.target = fold.clone().addScaledVector(t, Math.cos(a) * d / R2).addScaledVector(b, Math.sin(a) * d / R2).normalize();
            this.timer = 6;
          }
        }
        if (this.target && arcTo(this.normal, this.target) > 0.12) {
          const ok = this.stepToward(this.target.clone().sub(this.normal), 0.55 * dt, frame, 99);
          moving = ok ? 0.45 : 0;
          if (!ok) this.target = null;
          this.mode = 'stand';
        } else { this.target = null; this.mode = 'graze'; }
        if (toPlayer < 2.2) this.mode = this.rng.next() < 0.002 ? 'cheer' : this.mode;
      }
    } else {
      // ---------------------------------------------------------- wild
      const near = toPlayer;
      const scare = (kind === 'flock' ? 2.0 : 2.35) + (frame.sprinting ? 0.6 : 0);
      switch (kind) {
        case 'dozy':
        case 'mesa': {
          this.mode = near < 1.3 ? 'peek' : 'sleep';
          break;
        }
        case 'rock': {
          if (near < 1.9) { if (!this.revealed) { this.revealed = true; bleats.push({ id: this.id, position: this.position.clone(), pitch: 0.9, loud: true }); } this.mode = 'peek'; }
          else if (near > 2.6) { this.revealed = false; this.mode = 'curl'; }
          break;
        }
        case 'hidden': {
          if (near < 5.5 && time > this.nextPeek) { this.peekUntil = time + 1.4; this.nextPeek = time + this.rng.range(2.5, 4.5); bleats.push({ id: this.id, position: this.position.clone(), pitch: 1.2, loud: false }); }
          const peeking = time < this.peekUntil;
          this.mode = peeking ? 'peek' : 'graze';
          this.lift += ((peeking ? 0.42 : 0) - this.lift) * (1 - Math.exp(-dt * 8));
          break;
        }
        case 'skittish':
        case 'flock': {
          if (near < scare && this.flee <= 0) {
            this.flee = this.rng.range(0.7, 1.05);
            this.fleeDir.copy(this.away(frame.player)).applyAxisAngle(this.normal, this.rng.range(-0.45, 0.45));
            bleats.push({ id: this.id, position: this.position.clone(), pitch: 1.3, loud: true });
          }
          const limit = this.def.roam * 1.7;
          if (kind === 'flock' && this.flockTarget && this.flee <= 0) {
            const gap = arcTo(this.normal, this.flockTarget);
            if (gap > 0.15) { moving = this.stepToward(this.flockTarget.clone().sub(this.normal), Math.min(gap, 1.6 * dt), frame, limit) ? 0.6 : 0; this.mode = 'stand'; }
            else this.mode = 'graze';
          } else if (this.flee > 0) {
            this.flee -= dt;
            const moved = this.run(frame, kind === 'flock' ? 2.1 : 2.5, limit);
            moving = moved ? 1.5 : 0;
            this.mode = 'stand';
            if (!moved && this.nextBleat < time) { this.nextBleat = time + 0.9; bleats.push({ id: this.id, position: this.position.clone(), pitch: 1.45, loud: true }); }
            if (this.flee <= 0) this.timer = this.rng.range(1.2, 2.5);
          } else {
            // graze and amble
            if (this.timer <= 0) {
              this.timer = this.rng.range(2, 5);
              this.target = this.rng.next() < 0.5 ? null : this.home.clone().addScaledVector(sphereTangent(this.home, new Vector3(this.rng.range(-1, 1), this.rng.range(-1, 1), this.rng.range(-1, 1))), this.rng.range(0, this.def.roam) / R2).normalize();
            }
            if (this.target && arcTo(this.normal, this.target) > 0.15) {
              moving = this.stepToward(this.target.clone().sub(this.normal), 0.4 * dt, frame, limit) ? 0.4 : 0;
              if (!moving) this.target = null;
              this.mode = 'stand';
            } else this.mode = near < 4 ? 'stand' : 'graze';
            if (near < 4.5) this.turnToward(this.away(frame.player).negate(), dt, 2);
          }
          break;
        }
        case 'bouncy': {
          if (this.hop < 0 && this.timer <= 0) {
            // pick a hop: away from the courier when close, back home when far out
            const length = this.rng.range(0.7, 1.15);
            let heading = near < 2.4 ? this.away(frame.player) : sphereTangent(this.normal, new Vector3(this.rng.range(-1, 1), this.rng.range(-1, 1), this.rng.range(-1, 1)));
            if (arcTo(this.normal, this.home) > this.def.roam) heading = sphereTangent(this.normal, this.home.clone().sub(this.normal));
            let chosen: Vector3 | null = null;
            for (const swerve of [0, 0.8, -0.8, 1.6, -1.6, Math.PI]) {
              const d = heading.clone().applyAxisAngle(this.normal, swerve);
              const next = this.normal.clone().addScaledVector(d, length / R2).normalize();
              const b = next.clone().multiplyScalar(this.world.sampleRadius(next));
              if (frame.blocks(this.position, b)) continue;
              if (arcTo(next, this.home) > this.def.roam * 1.6) continue;
              chosen = next; break;
            }
            this.hopFrom.copy(this.normal);
            this.hopTo.copy(chosen ?? this.normal);
            this.hop = 0;
            this.hopTime = near < 2.4 ? 0.42 : 0.55;
            if (chosen) this.forward.copy(sphereTangent(this.normal, chosen.clone().sub(this.normal)));
          }
          if (this.hop >= 0) {
            this.hop += dt / this.hopTime;
            const u = clamp(this.hop);
            const air = clamp((u - 0.18) / 0.64);
            this.normal.copy(this.hopFrom).lerp(this.hopTo, smooth(air)).normalize();
            this.lift = Math.sin(Math.PI * air) * 0.5;
            hopPhase = u;
            this.mode = 'hop';
            if (this.hop >= 1) { this.hop = -1; this.lift = 0; this.timer = near < 2.4 ? this.rng.range(0.05, 0.2) : this.rng.range(0.5, 1.3); }
          } else this.mode = 'stand';
          break;
        }
      }
      // a bleat now and then tells you where a sheep is
      if (near < 7.5 && time > this.nextBleat) {
        this.nextBleat = time + this.rng.range(4.5, 8.5);
        if (kind !== 'rock' || this.revealed) bleats.push({ id: this.id, position: this.position.clone(), pitch: kind === 'dozy' || kind === 'mesa' ? 0.8 : 1, loud: false });
      }
      if (near < 3.2 && (kind === 'dozy' || kind === 'mesa' || kind === 'rock' || kind === 'hidden')) this.turnToward(frame.player.clone().sub(this.position), dt, 1.5);
    }

    this.speed += (moving - this.speed) * (1 - Math.exp(-dt * 10));
    this.place();
    if (!visible) return;
    let look: Vector3 | null = null;
    if (toPlayer < 4 && this.state !== 'flying' && this.mode !== 'sleep' && this.mode !== 'curl') {
      this.character.group.updateMatrixWorld();
      look = tmp.copy(frame.player).addScaledVector(tmp2.copy(frame.player).normalize(), 0.8).applyMatrix4(inverse.copy(this.character.group.matrixWorld).invert());
    }
    this.character.update({
      dt, moving: this.speed, mode: this.mode, hop: hopPhase, look,
      bleat: time < this.bleatUntil || this.bleatFlash > time, bow: this.state !== 'wild',
    });
  }

  /** Mouth open briefly (called when the herd plays this sheep's bleat). */
  bleatFlash = 0;
}

export class Herd {
  readonly sheep: Sheep[];
  private readonly flockCenter = new Vector3();
  private readonly flockHome = new Vector3();
  private flockFlee = 0;
  private readonly flockDir = new Vector3();
  private readonly flockTarget = new Vector3();
  private flockTimer = 0;
  private readonly spots: Vector3[];
  private spotIndex = 0;
  onLanded: (sheep: Sheep) => void = () => {};

  constructor(private readonly world: World2) {
    this.sheep = SHEEP.map(def => {
      const sheep = new Sheep(def, world, world.anchors.sheep[def.id]);
      sheep.onLanded = s => this.onLanded(s);
      return sheep;
    });
    const flock = this.sheep.filter(s => s.def.kind === 'flock');
    this.flockCenter.copy(flock[0].home);
    this.flockHome.copy(this.flockCenter);
    this.flockTarget.copy(this.flockCenter);
    // spread the flock around its centre
    flock.forEach((s, i) => {
      const t = sphereTangent(this.flockCenter).applyAxisAngle(this.flockCenter, i * Math.PI * 2 / 3);
      s.normal.copy(this.flockCenter).addScaledVector(t, 0.55 / R2).normalize();
    });
    // landing spots inside the fold, a loose spiral
    const fold = dir(FOLD.lat, FOLD.lon);
    const t = sphereTangent(fold), b = new Vector3().crossVectors(fold, t);
    this.spots = SHEEP.map((_, i) => {
      const a = i * 2.39996, d = 0.35 + Math.sqrt(i / SHEEP.length) * (FOLD.radius - 0.85);
      return fold.clone().addScaledVector(t, Math.cos(a) * d / R2).addScaledVector(b, Math.sin(a) * d / R2).normalize();
    });
  }

  get(id: SheepId): Sheep { return this.sheep.find(s => s.id === id)!; }
  get homeCount(): number { return this.sheep.filter(s => s.state === 'home').length; }
  get wildCount(): number { return this.sheep.filter(s => s.state === 'wild').length; }

  private nextSpot(): Vector3 { return this.spots[this.spotIndex++ % this.spots.length]; }

  restoreHome(ids: ReadonlySet<SheepId>): void {
    for (const sheep of this.sheep) if (ids.has(sheep.id)) sheep.settleHome(this.nextSpot());
  }

  capture(sheep: Sheep, time: number): void { sheep.capture(time, this.nextSpot()); }

  nearestWild(position: Vector3): Sheep | null {
    let best: Sheep | null = null, distance = Infinity;
    for (const sheep of this.sheep) {
      if (!sheep.wild) continue;
      const d = sheep.position.distanceTo(position);
      if (d < distance) { distance = d; best = sheep; }
    }
    return best;
  }

  update(frame: HerdFrame): Bleat[] {
    const bleats: Bleat[] = [];
    // the flock drifts as one: a shared centre that wanders and flees
    const flock = this.sheep.filter(s => s.def.kind === 'flock' && s.wild);
    if (flock.length) {
      const player = frame.player.clone().normalize();
      const near = Math.min(...flock.map(s => arcTo(s.normal, player)));
      this.flockTimer -= frame.dt;
      if (near < 2.0 + (frame.sprinting ? 0.6 : 0) && this.flockFlee <= 0) {
        this.flockFlee = 0.9;
        this.flockDir.copy(sphereTangent(this.flockCenter, this.flockCenter.clone().sub(player)));
      }
      if (this.flockFlee > 0) {
        this.flockFlee -= frame.dt;
        const next = this.flockCenter.clone().addScaledVector(sphereTangent(this.flockCenter, this.flockDir), 1.7 * frame.dt / R2).normalize();
        if (arcTo(next, this.flockHome) < 4.2) this.flockCenter.copy(next);
        else this.flockDir.applyAxisAngle(this.flockCenter, 1.2);
      } else if (this.flockTimer <= 0) {
        this.flockTimer = 4 + Math.random() * 3;
        this.flockTarget.copy(this.flockHome).addScaledVector(sphereTangent(this.flockHome, new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)), Math.random() * 2.2 / R2).normalize();
      } else {
        const gap = arcTo(this.flockCenter, this.flockTarget);
        if (gap > 0.1) this.flockCenter.addScaledVector(sphereTangent(this.flockCenter, this.flockTarget.clone().sub(this.flockCenter)), Math.min(gap, 0.5 * frame.dt) / R2).normalize();
      }
      flock.forEach((s, i) => {
        const t = sphereTangent(this.flockCenter).applyAxisAngle(this.flockCenter, i * Math.PI * 2 / 3 + 0.4);
        s.flockTarget = this.flockCenter.clone().addScaledVector(t, 0.6 / R2).normalize();
      });
    }
    const player = frame.player;
    for (const sheep of this.sheep) {
      const visible = sheep.position.distanceTo(player) < 15 || sheep.state === 'flying';
      sheep.update(frame, bleats, visible);
    }
    // home sheep keep a little personal space
    const home = this.sheep.filter(s => s.state === 'home');
    for (let i = 0; i < home.length; i++) for (let j = i + 1; j < home.length; j++) {
      const a = home[i], b = home[j];
      const d = arcTo(a.normal, b.normal);
      if (d < 0.6 && d > 1e-4) {
        const push = (0.6 - d) * 0.5 / R2;
        const ab = sphereTangent(a.normal, b.normal.clone().sub(a.normal));
        a.normal.addScaledVector(ab, -push).normalize();
        b.normal.addScaledVector(sphereTangent(b.normal, a.normal.clone().sub(b.normal)), -push).normalize();
      }
    }
    return bleats;
  }
}
