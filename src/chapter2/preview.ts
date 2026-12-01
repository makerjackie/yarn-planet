import { Color, CylinderGeometry, DirectionalLight, HemisphereLight, Mesh, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { createInkRenderer } from '../render';
import { createPlanetShadows } from '../shadows';
import { createToonMaterial, PALETTE, toonShared } from '../art/toon';
import { revival } from '../art/revival';
import type { Character, CharacterPose } from '../contracts';
import type { HumanoidSpec } from '../character/humanoid';
import { FENNEL, MIRA, NELL, createSpecCharacter } from './characters';
import { createSheep, type SheepCharacter, type SheepPose } from './sheep';

/** Dev-only gallery for the chapter 2 cast and cloud sheep (chapter2-preview.html).
 * Deterministic fixed-step updates for repeatable screenshots:
 *   preview.humans([{ id: 'nell', x: -1 }]); preview.sheep([{ id: 's0', wool: '#f7b6c8', seed: 1, mode: 'graze' }]);
 *   preview.set('nell', { gesture: 'work' }); preview.advance(1); preview.cam(0, 1, 6, 0, 0.5, 0); preview.render(); */

const BASE_Y = 14;
const SPECS: Record<string, HumanoidSpec> = { nell: NELL, fennel: FENNEL, mira: MIRA };

type HumanPatch = Partial<Omit<CharacterPose, 'lookAt'>> & { lookAt?: [number, number, number] | null; x?: number; z?: number; yaw?: number };
type SheepPatch = Partial<Omit<SheepPose, 'look'>> & { look?: [number, number, number] | null; x?: number; y?: number; z?: number; yaw?: number; bowColor?: string };

interface HumanEntry { kind: 'human'; character: Character; pose: CharacterPose; look: Vector3 | null; x: number; y: number; z: number; yaw: number }
interface SheepEntry { kind: 'sheep'; sheep: SheepCharacter; pose: SheepPose; look: [number, number, number] | null; x: number; y: number; z: number; yaw: number }

async function boot() {
  const scene = new Scene();
  scene.background = new Color('#e9e4d8');
  const renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputColorSpace = 'srgb';
  document.querySelector('#world')!.appendChild(renderer.domElement);
  const camera = new PerspectiveCamera(32, innerWidth / innerHeight, 0.1, 200);
  scene.add(new HemisphereLight('#fff5df', '#537d76', 2));
  const sun = new DirectionalLight('#fff0d5', 2.1);
  sun.position.copy(toonShared.uLightPosition.value);
  scene.add(sun);
  const ground = new Mesh(new CylinderGeometry(6, 6, 1, 48).translate(0, -0.5, 0), createToonMaterial({ color: PALETTE.grass }));
  ground.position.y = BASE_Y;
  scene.add(ground);
  const shadows = createPlanetShadows(renderer, scene, sun);
  const ink = await createInkRenderer(renderer, scene, camera);

  const entries = new Map<string, HumanEntry | SheepEntry>();
  let elapsed = 0;
  const target = new Vector3();
  const cam = (x: number, y: number, z: number, tx: number, ty: number, tz: number, fov = 32) => {
    camera.position.set(x, BASE_Y + y, z);
    camera.fov = fov; camera.updateProjectionMatrix();
    target.set(tx, BASE_Y + ty, tz);
    camera.lookAt(target);
  };
  cam(0, 1.2, 7, 0, 0.5, 0);
  const place = (entry: HumanEntry | SheepEntry) => {
    const group = entry.kind === 'human' ? entry.character.group : entry.sheep.group;
    group.position.set(entry.x, BASE_Y + entry.y, entry.z);
    group.rotation.y = entry.yaw;
  };
  const remove = (id: string) => {
    const entry = entries.get(id);
    if (!entry) return;
    if (entry.kind === 'human') scene.remove(entry.character.group);
    else { scene.remove(entry.sheep.group); entry.sheep.dispose(); }
    entries.delete(id);
  };
  const step = (entry: HumanEntry | SheepEntry, dt: number) => {
    if (entry.kind === 'human') {
      entry.pose.elapsed = elapsed; entry.pose.dt = dt; entry.pose.lookAt = entry.look;
      entry.character.group.updateMatrixWorld(true);
      entry.character.update(entry.pose);
    } else {
      entry.pose.dt = dt;
      entry.pose.look = entry.look ? new Vector3(...entry.look) : null;
      entry.sheep.update(entry.pose);
    }
  };

  const api = {
    ready: true,
    clear() { for (const id of [...entries.keys()]) remove(id); },
    humans(list: { id: string; spec?: string; x?: number; z?: number; yaw?: number }[]) {
      for (const item of list) {
        remove(item.id);
        const character = createSpecCharacter(SPECS[item.spec ?? item.id]);
        scene.add(character.group);
        const entry: HumanEntry = { kind: 'human', character, pose: { elapsed: 0, dt: 1 / 60, moving: 0, airborne: false, verticalSpeed: 0 }, look: null, x: item.x ?? 0, y: 0, z: item.z ?? 0, yaw: item.yaw ?? 0 };
        entries.set(item.id, entry);
        place(entry);
      }
      return list.map(item => (entries.get(item.id) as HumanEntry).character.height);
    },
    sheep(list: ({ id: string; wool: string; face?: string; seed: number; scale?: number } & SheepPatch)[]) {
      for (const item of list) {
        remove(item.id);
        const sheep = createSheep({ wool: item.wool, face: item.face, seed: item.seed, scale: item.scale });
        scene.add(sheep.group);
        const entry: SheepEntry = { kind: 'sheep', sheep, pose: { dt: 1 / 60, moving: 0, mode: 'stand' }, look: null, x: 0, y: 0, z: 0, yaw: 0 };
        entries.set(item.id, entry);
        api.set(item.id, item);
      }
      return list.map(item => (entries.get(item.id) as SheepEntry).sheep.stats());
    },
    set(id: string, patch: HumanPatch | SheepPatch) {
      const entry = entries.get(id)!;
      const { x, z, yaw } = patch;
      if (x !== undefined) entry.x = x;
      if (z !== undefined) entry.z = z;
      if (yaw !== undefined) entry.yaw = yaw;
      if (entry.kind === 'human') {
        const { lookAt, x: _x, z: _z, yaw: _yaw, ...rest } = patch as HumanPatch;
        Object.assign(entry.pose, rest);
        if (lookAt !== undefined) entry.look = lookAt ? new Vector3(lookAt[0], BASE_Y + lookAt[1], lookAt[2]) : null;
      } else {
        const { look, x: _x, y, z: _z, yaw: _yaw, bowColor, ...rest } = patch as SheepPatch & { id?: string; wool?: string; face?: string; seed?: number; scale?: number };
        delete (rest as Record<string, unknown>).id; delete (rest as Record<string, unknown>).wool; delete (rest as Record<string, unknown>).face;
        delete (rest as Record<string, unknown>).seed; delete (rest as Record<string, unknown>).scale;
        Object.assign(entry.pose, rest);
        if (y !== undefined) entry.y = y;
        if (look !== undefined) entry.look = look;
        if (bowColor) entry.sheep.setBowColor(bowColor);
      }
      place(entry);
    },
    advance(seconds: number, dt = 1 / 60) {
      const steps = Math.round(seconds / dt);
      for (let i = 0; i < steps; i++) { elapsed += dt; for (const entry of entries.values()) step(entry, dt); }
    },
    advanceOne(id: string, seconds: number, dt = 1 / 60) {
      const entry = entries.get(id)!;
      const steps = Math.round(seconds / dt);
      for (let i = 0; i < steps; i++) { elapsed += dt; step(entry, dt); }
    },
    cam,
    revive(on: boolean) {
      revival.reset();
      if (on) revival.addWave(new Vector3(0, BASE_Y, 0), 60, { instant: true });
    },
    render() {
      scene.updateMatrixWorld(true);
      shadows.refresh(); ink.refresh();
      ink.render(1 / 60);
    },
    stats: () => ink.stats(),
    /** Count non-finite vertex positions across every character mesh. */
    check() {
      let bad = 0;
      scene.traverse(o => {
        const mesh = o as Mesh;
        if (!mesh.isMesh || mesh === ground) return;
        const array = mesh.geometry.getAttribute('position').array as ArrayLike<number>;
        for (let i = 0; i < array.length; i++) if (!Number.isFinite(array[i])) { bad++; break; }
      });
      return bad;
    },
    sheepStats: (id: string) => (entries.get(id) as SheepEntry).sheep.stats(),
    humanStats: (id: string) => {
      let triangles = 0, calls = 0;
      (entries.get(id) as HumanEntry).character.group.traverse(o => {
        const mesh = o as Mesh;
        if (mesh.isMesh) { calls++; triangles += (mesh.geometry.index?.count ?? 0) / 3; }
      });
      return { triangles, calls };
    },
  };
  (window as unknown as { preview: typeof api }).preview = api;
  addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); ink.resize(innerWidth, innerHeight); });
}
boot();
