import type { StorageLike } from '../journey';
import { SHEEP_IDS, type SheepId } from './data';

/** Chapter-two save: sheep at home, the rings you walked, story flags, the
 * finale ribbon and the last pose. Separate from chapter one's keys. */

export const CH2_SAVE_KEY = 'yarn:chapter2:v1';

export interface Chapter2Save {
  version: 1;
  home: SheepId[];
  /** Finished lasso rings, quantized flat xyz. */
  rings: number[][];
  flags: string[];
  ribbon: number[][] | null;
  pose: { position: [number, number, number]; forward: [number, number, number] } | null;
}

const empty = (): Chapter2Save => ({ version: 1, home: [], rings: [], flags: [], ribbon: null, pose: null });
const numbers = (value: unknown): value is number[] => Array.isArray(value) && value.length % 3 === 0 && value.every(n => typeof n === 'number' && Number.isFinite(n));
const vector = (value: unknown): value is [number, number, number] => Array.isArray(value) && value.length === 3 && value.every(n => typeof n === 'number' && Number.isFinite(n));

export function parseChapter2Save(raw: string | null): Chapter2Save | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (!value || value.version !== 1 || !Array.isArray(value.home) || !Array.isArray(value.flags)) return null;
    const home = [...new Set(value.home.filter((id: unknown) => SHEEP_IDS.includes(id as SheepId)))] as SheepId[];
    const rings = Array.isArray(value.rings) ? value.rings.filter(numbers).slice(-40) : [];
    const flags = value.flags.filter((flag: unknown) => typeof flag === 'string');
    const ribbon = Array.isArray(value.ribbon) && value.ribbon.every(numbers) ? value.ribbon : null;
    const pose = value.pose && vector(value.pose.position) && vector(value.pose.forward) ? { position: value.pose.position, forward: value.pose.forward } : null;
    return { version: 1, home, rings, flags, ribbon, pose };
  } catch { return null; }
}

function browserStorage(): StorageLike | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

export class Chapter2Progress {
  private state = empty();
  persistenceAvailable: boolean;
  invalidSave = false;

  constructor(private readonly storage: StorageLike | null = browserStorage()) {
    this.persistenceAvailable = storage !== null;
    try {
      const raw = storage?.getItem(CH2_SAVE_KEY) ?? null;
      const parsed = parseChapter2Save(raw);
      if (raw && !parsed) this.invalidSave = true;
      if (parsed) this.state = parsed;
    } catch { this.persistenceAvailable = false; }
  }

  get home(): ReadonlySet<SheepId> { return new Set(this.state.home); }
  get rings(): readonly number[][] { return this.state.rings; }
  get ribbon(): number[][] | null { return this.state.ribbon; }
  get pose() { return this.state.pose; }
  get hasProgress(): boolean { return this.state.home.length > 0 || this.state.flags.length > 0; }
  has(flag: string): boolean { return this.state.flags.includes(flag); }
  flag(flag: string): void { if (!this.has(flag)) { this.state.flags.push(flag); this.persist(); } }
  bringHome(ids: SheepId[], ring: number[] | null): void {
    for (const id of ids) if (!this.state.home.includes(id)) this.state.home.push(id);
    if (ring) { this.state.rings.push(ring); if (this.state.rings.length > 40) this.state.rings.shift(); }
    this.persist();
  }
  setRibbon(chunks: number[][]): void { this.state.ribbon = chunks; this.persist(); }
  savePose(position: [number, number, number], forward: [number, number, number]): void { this.state.pose = { position, forward }; this.persist(); }
  restart(): void {
    this.state = empty();
    try { this.storage?.removeItem(CH2_SAVE_KEY); } catch { this.persistenceAvailable = false; }
  }
  private persist(): void {
    if (!this.storage) return;
    try { this.storage.setItem(CH2_SAVE_KEY, JSON.stringify(this.state)); this.persistenceAvailable = true; }
    catch { this.persistenceAvailable = false; }
  }
}
