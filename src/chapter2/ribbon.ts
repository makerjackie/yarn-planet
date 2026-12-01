import { Color, Group, Vector3 } from 'three';
import { Cord } from '../thread/cord';
import { PathRecorder, STEP_DISTANCE, THREAD_LIFT, liveSag, quantize, simplifyPath, type Drape } from '../thread/path';
import { GATE_ANGLES, RIBBON_COLOR, ribbonPoint } from './data';

/** The finale: a golden ribbon carried all the way around the planet,
 * through four gates and back to the spindle. Long enough to need several
 * cords (one cord holds ~70 units), so it is laid in chunks. */

const CHUNK_POINTS = 120;

export class Ribbon {
  readonly group = new Group();
  private readonly recorder = new PathRecorder(260);
  private readonly cords: Cord[] = [];
  private chunkStart = 0;
  private live: Cord | null = null;
  private now = 0;
  private laid = 0;
  private stepIndex = 0;
  private readonly lifted = new Vector3();
  private readonly tip = new Vector3();
  private readonly scratch = new Vector3();
  readonly passed = [false, false, false, false];
  private readonly gates = GATE_ANGLES.map(t => ribbonPoint(t));
  carrying = false;
  onStep: (index: number) => void = () => {};
  onGate: (index: number) => void = () => {};
  private pulseAt = -100;
  /** Settled chunks (quantized xyz), for the save. */
  readonly chunks: number[][] = [];

  constructor(private readonly sampleRadius: (normal: Vector3) => number, private readonly gatePositions: Vector3[]) {
    this.group.name = 'Ribbon';
  }

  private readonly drape: Drape = (t, gap, p) => {
    const length = Math.hypot(p[0], p[1], p[2]) || 1;
    this.scratch.set(p[0] / length, p[1] / length, p[2] / length);
    const hang = Math.min(0.2, gap * 0.1) * 4 * t * (1 - t);
    const radius = Math.max(length - hang, this.sampleRadius(this.scratch) + THREAD_LIFT);
    p[0] = this.scratch.x * radius; p[1] = this.scratch.y * radius; p[2] = this.scratch.z * radius;
  };

  private newCord(): Cord {
    const cord = new Cord('power', 3 + this.cords.length);
    cord.radius = 0.055;
    const tint = new Color(RIBBON_COLOR);
    cord.material.uniforms.uColor.value = tint;
    (cord.material as unknown as { color: Color }).color = tint;
    this.group.add(cord.mesh);
    this.cords.push(cord);
    return cord;
  }

  get gatesPassed(): number { return this.passed.filter(Boolean).length; }
  get allGates(): boolean { return this.passed.every(Boolean); }
  get length(): number { return this.recorder.length; }

  begin(start: Vector3, normal: Vector3): void {
    this.carrying = true;
    this.lifted.copy(start).addScaledVector(normal, THREAD_LIFT);
    this.recorder.begin(this.lifted.x, this.lifted.y, this.lifted.z);
    this.chunkStart = 0;
    this.live = this.newCord();
    this.live.commit(this.recorder.points, 1);
    this.tip.copy(this.lifted);
  }

  /** Reel the whole ribbon back to the spindle (R). Gates reset. */
  cancel(): void {
    this.carrying = false;
    for (const cord of this.cords) { cord.mesh.removeFromParent(); cord.geometry.dispose(); }
    this.cords.length = 0;
    this.chunks.length = 0;
    this.live = null;
    this.recorder.clear();
    this.passed.fill(false);
  }

  update(time: number, playerPosition: Vector3, playerNormal: Vector3, grounded: boolean, spoolTip?: Vector3): void {
    this.now = time;
    const u = (time - this.pulseAt) / 6;
    for (const cord of this.cords) {
      const uniforms = cord.material.uniforms;
      uniforms.uFlash.value = u >= 0 && u < 1 ? 0.45 * (1 - u) : 0;
      uniforms.uPulse.value = u >= 0 && u < 1 ? u * cord.length : -1;
    }
    if (!this.carrying || !this.live) return;
    if (grounded && !this.recorder.full) {
      this.lifted.copy(playerPosition).addScaledVector(playerNormal, THREAD_LIFT);
      const before = this.recorder.length;
      const added = this.recorder.record(this.lifted.x, this.lifted.y, this.lifted.z, this.drape);
      if (added) {
        this.laid += this.recorder.length - before;
        const index = Math.floor(this.laid / STEP_DISTANCE);
        if (index > this.stepIndex) { this.stepIndex = index; this.onStep(index); }
        if (this.recorder.count - this.chunkStart > CHUNK_POINTS) this.freezeChunk();
        this.live.commit(this.recorder.points.subarray(this.chunkStart * 3), this.recorder.count - this.chunkStart);
      }
    }
    for (let i = 0; i < 4; i++) {
      if (!this.passed[i] && playerPosition.distanceTo(this.gatePositions[i]) < 1.25) { this.passed[i] = true; this.onGate(i); }
    }
    this.tip.copy(spoolTip ?? playerPosition);
    const n = this.recorder.count - this.chunkStart;
    const span = Math.hypot(this.tip.x - this.recorder.lastX(), this.tip.y - this.recorder.lastY(), this.tip.z - this.recorder.lastZ());
    this.live.setTail(this.recorder.points.subarray(this.chunkStart * 3), n, this.tip.x, this.tip.y, this.tip.z, liveSag(span, 1, false), 0, time);
  }

  private freezeChunk(): void {
    const from = this.chunkStart, to = this.recorder.count;
    const points = this.recorder.points.subarray(from * 3, to * 3);
    const simplified = quantize(simplifyPath(points, to - from));
    this.live!.settle(Float32Array.from(simplified), simplified.length / 3);
    this.chunks.push(simplified);
    this.chunkStart = to - 1;
    this.live = this.newCord();
  }

  /** Close the ribbon at the spindle; everything settles and a light runs around the planet. */
  finish(end: Vector3): void {
    if (!this.live) return;
    const from = this.chunkStart, to = this.recorder.count;
    const points = Array.from(this.recorder.points.subarray(from * 3, to * 3));
    points.push(end.x, end.y, end.z);
    const simplified = quantize(simplifyPath(Float32Array.from(points), points.length / 3));
    this.live.settle(Float32Array.from(simplified), simplified.length / 3);
    this.chunks.push(simplified);
    this.live = null;
    this.carrying = false;
    this.pulseAt = this.now;
  }

  /** Rebuild a finished ribbon from saved chunks (falls back to the stitched path). */
  restore(chunks: number[][] | null): void {
    this.cancel();
    if (!chunks || !chunks.length) { this.restoreAround(); return; }
    for (const chunk of chunks) {
      const cord = this.newCord();
      cord.settle(Float32Array.from(chunk), chunk.length / 3);
      this.chunks.push(chunk);
    }
    this.passed.fill(true);
  }

  /** Saved finale: draw the ribbon along the stitched path, without a walk. */
  restoreAround(): void {
    this.cancel();
    const steps = 360;
    const ring: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const n = ribbonPoint(i / steps * Math.PI * 2);
      const r = this.sampleRadius(n) + THREAD_LIFT;
      ring.push(n.x * r, n.y * r, n.z * r);
    }
    for (let c = 0; c < 4; c++) {
      const slice = ring.slice(c * 90 * 3, (c * 90 + 91) * 3);
      const cord = this.newCord();
      cord.settle(Float32Array.from(slice), slice.length / 3);
    }
    this.passed.fill(true);
    void this.gates;
  }
}
