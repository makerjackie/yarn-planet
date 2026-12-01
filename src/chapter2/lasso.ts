import { Color, Group, Mesh, Vector3 } from 'three';
import { Cord } from '../thread/cord';
import { PathRecorder, STEP_DISTANCE, THREAD_LIFT, liveSag, quantize, reelDuration, simplifyPath, easeOutBack, type Drape } from '../thread/path';
import { threadClock } from '../thread/shaders';
import { createToonMaterial } from '../art/toon';
import { LASSO_CAPACITY, LASSO_COLOR, R2 } from './data';
import {
  crossesPath, findClosure, loopCircle, loopPoints, loopPolygon, pointInPolygon, polygonArea, project, tangentPlane, type TangentPlane,
} from './loop';
import { BALL_GEOMETRY } from './shapes';

/** The lasso: plant a stake, walk around something, and the moment your path
 * crosses itself the loop closes. The yarn on the ground is also a fence:
 * sheep will not step over it. Finished loops stay on the planet as rings. */

export interface LassoFrame { time: number; dt: number; playerPosition: Vector3; playerNormal: Vector3; grounded: boolean; spoolTip?: Vector3 }

export interface ClosedLoop {
  /** Flat xyz of the closed ring (first point repeated at the end). */
  points: number[];
  center: Vector3;
  radius: number;
  /** Is a world position inside the ring? */
  contains(position: Vector3): boolean;
}

interface Ring { cord: Cord; length: number; pulseAt: number; points: number[]; fadeAt: number }

const color = (hex: string) => new Color(hex);

export class Lasso {
  readonly group = new Group();
  private readonly recorder = new PathRecorder(LASSO_CAPACITY);
  private planar = new Float32Array(this.recorder.points.length / 3 * 2);
  private plane: TangentPlane | null = null;
  private readonly live: Cord;
  private readonly stake: Mesh;
  private readonly rings: Ring[] = [];
  private state: 'idle' | 'laying' | 'reeling' = 'idle';
  private reelStart = 0;
  private reelDuration = 1;
  private reelLength = 0;
  private now = 0;
  private laid = 0;
  private stepIndex = 0;
  private popAt = -10;
  private readonly tip = new Vector3();
  private readonly lifted = new Vector3();
  private readonly scratch = new Vector3();
  private readonly flat: [number, number] = [0, 0];
  private readonly flat2: [number, number] = [0, 0];
  onStep: (index: number) => void = () => {};

  constructor(private readonly sampleRadius: (normal: Vector3) => number) {
    this.group.name = 'Lasso';
    this.live = this.makeCord(7);
    const stakeMaterial = createToonMaterial({ color: LASSO_COLOR, alwaysAlive: true, name: 'LassoStake' });
    this.stake = new Mesh(BALL_GEOMETRY, stakeMaterial);
    this.stake.scale.setScalar(0.09);
    this.stake.visible = false;
    this.group.add(this.stake);
  }

  private makeCord(seed: number): Cord {
    const cord = new Cord('lights', seed);
    cord.radius = 0.04;
    const tint = color(LASSO_COLOR);
    cord.material.uniforms.uColor.value = tint;
    (cord.material as unknown as { color: Color }).color = tint;
    this.group.add(cord.mesh);
    return cord;
  }

  get laying(): boolean { return this.state === 'laying'; }
  get busy(): boolean { return this.state !== 'idle'; }
  /** 0..1 yarn left on the spool. */
  get remaining(): number { return this.state === 'laying' ? this.recorder.remaining : 1; }
  get laidDistance(): number { return this.laid; }
  get ringCount(): number { return this.rings.length; }

  private readonly drape: Drape = (t, gap, p) => {
    const length = Math.hypot(p[0], p[1], p[2]) || 1;
    this.scratch.set(p[0] / length, p[1] / length, p[2] / length);
    const hang = Math.min(0.2, gap * 0.1) * 4 * t * (1 - t);
    const radius = Math.max(length - hang, this.sampleRadius(this.scratch) + THREAD_LIFT);
    p[0] = this.scratch.x * radius; p[1] = this.scratch.y * radius; p[2] = this.scratch.z * radius;
  };

  begin(position: Vector3, normal: Vector3): void {
    if (this.state !== 'idle') return;
    this.state = 'laying';
    this.plane = tangentPlane(normal);
    this.lifted.copy(position).addScaledVector(normal, THREAD_LIFT);
    this.recorder.begin(this.lifted.x, this.lifted.y, this.lifted.z);
    this.writePlanar(0);
    this.live.clear();
    this.live.commit(this.recorder.points, this.recorder.count);
    this.tip.copy(this.lifted);
    this.popAt = this.now;
    this.stake.position.copy(position).addScaledVector(normal, 0.05);
    this.stake.visible = true;
  }

  private writePlanar(from: number): void {
    const plane = this.plane!;
    const points = this.recorder.points;
    for (let i = from; i < this.recorder.count; i++) {
      project(plane, points[i * 3], points[i * 3 + 1], points[i * 3 + 2], this.flat);
      this.planar[i * 2] = this.flat[0]; this.planar[i * 2 + 1] = this.flat[1];
    }
  }

  /** Reel the yarn back (R, or the spool ran out). */
  cancel(): void {
    if (this.state !== 'laying') return;
    this.state = 'reeling';
    this.reelStart = this.now;
    this.reelLength = Math.max(0.01, this.live.length);
    this.reelDuration = reelDuration(this.reelLength);
    this.stake.visible = false;
  }

  /** Would a sheep stepping from a to b cross the yarn laid on the ground? */
  blocks(a: Vector3, b: Vector3): boolean {
    if (this.state !== 'laying' || !this.plane) return false;
    project(this.plane, a.x, a.y, a.z, this.flat);
    project(this.plane, b.x, b.y, b.z, this.flat2);
    const count = this.recorder.count;
    if (crossesPath(this.planar, count, this.flat[0], this.flat[1], this.flat2[0], this.flat2[1])) return true;
    // the live span between the last laid point and the courier is yarn too
    const lx = this.planar[(count - 1) * 2], ly = this.planar[(count - 1) * 2 + 1];
    const tip = project(this.plane, this.tip.x, this.tip.y, this.tip.z, [0, 0]);
    return crossesPath([lx, ly, tip[0], tip[1]], 2, this.flat[0], this.flat[1], this.flat2[0], this.flat2[1]);
  }

  /** Advance; returns a closed loop when the path crossed itself this frame,
   * or 'empty' when the spool ran out. */
  update(frame: LassoFrame): ClosedLoop | 'empty' | null {
    this.now = frame.time;
    threadClock.value = frame.time;
    this.updateRings();
    if (this.state === 'reeling') {
      const u = (this.now - this.reelStart) / this.reelDuration;
      const uniforms = this.live.material.uniforms;
      if (u >= 1) { this.live.clear(); this.state = 'idle'; return null; }
      uniforms.uClip.value = this.reelLength * (1 - u * u);
      uniforms.uReel.value = 1;
      return null;
    }
    if (this.state !== 'laying') return null;
    let closed: ClosedLoop | null = null;
    if (frame.grounded && !this.recorder.full) {
      this.lifted.copy(frame.playerPosition).addScaledVector(frame.playerNormal, THREAD_LIFT);
      const before = this.recorder.count, beforeLength = this.recorder.length;
      const added = this.recorder.record(this.lifted.x, this.lifted.y, this.lifted.z, this.drape);
      if (added) {
        this.laid += this.recorder.length - beforeLength;
        const index = Math.floor(this.laid / STEP_DISTANCE);
        if (index > this.stepIndex) { this.stepIndex = index; this.onStep(index); }
        this.writePlanar(before);
        // test each new segment in order (a fast step may add several)
        for (let c = before + 1; c <= this.recorder.count; c++) {
          const length = this.lengthTo(c);
          const closure = findClosure(this.planar, c, length);
          if (!closure) continue;
          const polygon = loopPolygon(this.planar, c, closure);
          if (polygonArea(polygon) < 0.35) continue;
          closed = this.close(c, closure, polygon);
          break;
        }
        if (!closed) this.live.commit(this.recorder.points, this.recorder.count);
      }
    }
    if (closed) return closed;
    if (this.recorder.full) { this.cancel(); return 'empty'; }
    // live span from the last laid point to the spool
    const spool = frame.spoolTip ?? frame.playerPosition;
    const popping = (this.now - this.popAt) / 0.3;
    if (popping < 1) this.tip.lerpVectors(this.stake.position, spool, easeOutBack(popping));
    else this.tip.copy(spool);
    const span = Math.hypot(this.tip.x - this.recorder.lastX(), this.tip.y - this.recorder.lastY(), this.tip.z - this.recorder.lastZ());
    const sag = popping < 1 ? 0 : liveSag(Math.min(span, 30), this.recorder.remaining, false);
    this.live.setTail(this.recorder.points, this.recorder.count, this.tip.x, this.tip.y, this.tip.z, sag, 0, this.now);
    const left = this.recorder.remaining;
    this.live.material.uniforms.uFlash.value = left < 0.2 ? (1 - left / 0.2) * 0.2 * (0.5 + 0.5 * Math.sin(this.now * 9)) : 0;
    return null;
  }

  private lengthTo(count: number): number {
    const p = this.recorder.points;
    let length = 0;
    for (let i = 1; i < count; i++) length += Math.hypot(p[i * 3] - p[i * 3 - 3], p[i * 3 + 1] - p[i * 3 - 2], p[i * 3 + 2] - p[i * 3 - 1]);
    return length;
  }

  private close(count: number, closure: Parameters<typeof loopPoints>[2], polygon: number[]): ClosedLoop {
    const raw = loopPoints(this.recorder.points, count, closure);
    const plane = this.plane!;
    this.addRing(raw, true);
    this.live.clear();
    this.recorder.clear();
    this.state = 'idle';
    this.stake.visible = false;
    const circle = loopCircle(raw, R2);
    const flat: [number, number] = [0, 0];
    return {
      points: raw, center: circle.center, radius: circle.radius,
      contains: (position: Vector3) => {
        if (position.clone().normalize().dot(plane.normal) < 0.2) return false;
        project(plane, position.x, position.y, position.z, flat);
        return pointInPolygon(flat[0], flat[1], polygon);
      },
    };
  }

  /** A finished ring (from a capture or a save). `pulse` runs a light around it. */
  addRing(points: ArrayLike<number>, pulse: boolean): number[] {
    const simplified = quantize(simplifyPath(points, points.length / 3, 0.01, 0.9));
    const cord = this.makeCord(11 + this.rings.length * 3.1);
    cord.settle(Float32Array.from(simplified), simplified.length / 3);
    this.rings.push({ cord, length: cord.length, pulseAt: pulse ? this.now : -100, points: simplified, fadeAt: -1 });
    return simplified;
  }

  /** Points of the newest ring (to save it). */
  lastRing(): number[] | null { return this.rings[this.rings.length - 1]?.points ?? null; }

  /** An empty loop: zip the newest ring away. */
  fadeLast(): void {
    const ring = this.rings[this.rings.length - 1];
    if (ring) ring.fadeAt = this.now + 0.5;
  }

  private updateRings(): void {
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const ring = this.rings[i];
      const uniforms = ring.cord.material.uniforms;
      if (ring.fadeAt >= 0 && this.now >= ring.fadeAt) {
        const u = (this.now - ring.fadeAt) / 0.7;
        if (u >= 1) { ring.cord.mesh.removeFromParent(); ring.cord.geometry.dispose(); this.rings.splice(i, 1); continue; }
        uniforms.uClip.value = ring.length * (1 - u * u);
        uniforms.uReel.value = 1;
        continue;
      }
      const u = (this.now - ring.pulseAt) / 1.4;
      if (u >= 0 && u < 1) { uniforms.uPulse.value = u * ring.length; uniforms.uFlash.value = 0.5 * (1 - u); }
      else if (uniforms.uPulse.value !== -1) { uniforms.uPulse.value = -1; uniforms.uFlash.value = 0; }
    }
  }

  /** Drop the live lasso and every ring (restart). */
  reset(): void {
    this.live.clear();
    this.recorder.clear();
    this.state = 'idle';
    this.stake.visible = false;
    for (const ring of this.rings) { ring.cord.mesh.removeFromParent(); ring.cord.geometry.dispose(); }
    this.rings.length = 0;
  }
}
