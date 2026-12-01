import { Group, Vector3, type Mesh } from 'three';
import type { Character, Gesture, Stance } from '../contracts';
import { createCharacter } from '../character';
import { createMarker } from '../residents/marker';
import { sphereOrientation, sphereTangent, turnHeading } from '../sphere';
import { FENNEL, MIRA, NELL, createSpecCharacter } from './characters';
import type { Npc2Id } from './data';
import type { Anchor } from './world';

/** Chapter-two residents: Mira the balloonist, Nell the shepherd, old Fennel
 * at the spinning wheel, and Button the cat, who stowed away in the basket. */

interface Idle { gesture: Gesture; stance?: Stance; mood: number }

const IDLES: Record<Npc2Id, (t: number, near: boolean) => Idle> = {
  mira: (t, near) => ({ gesture: !near && Math.sin(t * 0.31) > 0.75 ? 'work' : 'none', stance: 'hips', mood: 0.7 }),
  nell: (t, near) => ({ gesture: !near && Math.sin(t * 0.27 + 1) > 0.7 ? 'work' : 'none', stance: 'clasp', mood: 0.5 }),
  fennel: (_t, near) => ({ gesture: near ? 'none' : 'work', stance: 'fold', mood: 0.55 }),
  button: (t) => ({ gesture: Math.sin(t * 0.2) > -0.3 ? 'sit' : 'work', mood: 0.6 }),
};

export class Npc2 {
  readonly group = new Group();
  readonly character: Character;
  readonly marker: Mesh;
  readonly position = new Vector3();
  readonly normal = new Vector3();
  readonly forward = new Vector3();
  private readonly baseForward = new Vector3();
  readonly talkDistance: number;
  private override: { gesture: Gesture; until: number } | null = null;
  private elapsed = 0;
  mood = 0.4;

  constructor(readonly id: Npc2Id, anchor: Anchor) {
    this.character = id === 'button' ? createCharacter('cat') : createSpecCharacter(id === 'mira' ? MIRA : id === 'nell' ? NELL : FENNEL);
    this.group.name = `Npc:${id}`;
    this.group.add(this.character.group);
    this.position.copy(anchor.position);
    this.normal.copy(anchor.normal).normalize();
    this.forward.copy(sphereTangent(this.normal, anchor.forward));
    this.baseForward.copy(this.forward);
    this.talkDistance = id === 'button' ? 1.4 : 1.9;
    this.marker = createMarker();
    this.marker.visible = false;
    this.group.add(this.marker);
    this.sync();
  }

  get height(): number { return this.character.height; }
  get focus(): Vector3 { return this.position.clone().addScaledVector(this.normal, this.character.height * 0.82); }

  perform(gesture: Gesture, seconds = 2): void { this.override = { gesture, until: this.elapsed + seconds }; }

  private sync(): void {
    this.character.group.position.copy(this.position);
    this.character.group.quaternion.copy(sphereOrientation(this.normal, this.forward));
    this.marker.position.copy(this.position).addScaledVector(this.normal, this.character.height + 0.45 + Math.sin(this.elapsed * 2.4) * 0.05);
    this.marker.quaternion.copy(this.character.group.quaternion);
  }

  update(dt: number, player: Vector3, talking: boolean, speaking: boolean, visible: boolean): void {
    this.elapsed += dt;
    const distance = this.position.distanceTo(player);
    const near = distance < 4;
    const want = talking || distance < 3 ? player.clone().sub(this.position) : this.baseForward;
    this.forward.copy(turnHeading(this.forward, want, this.normal, 1 - Math.exp(-dt * (talking ? 5 : 2.5))));
    this.sync();
    if (!visible) return;
    const idle = IDLES[this.id](this.elapsed, near || talking);
    let gesture = idle.gesture;
    if (this.override && this.elapsed < this.override.until) gesture = this.override.gesture;
    else this.override = null;
    if (talking && gesture === 'work') gesture = 'none';
    this.mood += ((talking ? 0.85 : idle.mood) - this.mood) * (1 - Math.exp(-dt * 2));
    this.character.update({
      elapsed: this.elapsed, dt, moving: 0, airborne: false, verticalSpeed: 0,
      talking: talking && speaking, gesture, stance: idle.stance, mood: this.mood,
      lookAt: near || talking ? player.clone().addScaledVector(player.clone().normalize(), 0.9) : null,
    });
  }
}
