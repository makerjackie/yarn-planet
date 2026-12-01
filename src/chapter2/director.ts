import { Vector3 } from 'three';
import { revival } from '../art/revival';
import type { GameSound, Voice } from '../audio';
import { FOLD, LANDING_GLOW, LASSO_COLOR, R2, RIBBON_COLOR, SHEEP, dir, type Npc2Id, type SheepId } from './data';
import type { Herd, Sheep } from './herd';
import type { ClosedLoop, Lasso } from './lasso';
import { loopCircle } from './loop';
import type { Npc2 } from './npc';
import type { Chapter2Progress } from './progress';
import type { Ribbon } from './ribbon';
import type { Sound2 } from './sound';
import { lines2, t2, type Text2Key } from './text';
import type { World2 } from './world';

/** Chapter-two story: objectives, who says what, what happens when a loop
 * closes or a sheep lands, the golden ribbon walk and the finale. */

export interface Director2Ui {
  showNotice(text: () => string, seconds?: number): void;
  showCaption(text: () => string, seconds: number): void;
  showChapterEnd(): void;
  playFinale(): void;
  burst(position: Vector3, color: string): void;
}

export interface Objective2 { title: string; detail: string; target: Vector3 | null; targetName: string | null }

const VOICES: Record<Npc2Id, Voice> = { mira: 'mid', nell: 'child', fennel: 'low', button: 'cat' };
const TOTAL = SHEEP.length;
const FOLD_WAVES: [number, number][] = [[1, 3.6], [6, 6.5], [TOTAL, 9.5]];

export class Director2 {
  private pending: { at: number; run: () => void }[] = [];
  private clock = 0;
  onChange: () => void = () => {};
  finaleRunning = false;
  finaleAmount = 0;

  constructor(
    private readonly world: World2,
    private readonly herd: Herd,
    private readonly lasso: Lasso,
    private readonly ribbon: Ribbon,
    private readonly npcs: Npc2[],
    private readonly sound: GameSound,
    private readonly sound2: Sound2,
    private readonly progress: Chapter2Progress,
    private readonly ui: Director2Ui,
  ) {
    herd.onLanded = sheep => this.landed(sheep);
    ribbon.onGate = index => this.gate(index);
    ribbon.onStep = index => sound.threadStep(index, 'power');
    lasso.onStep = index => sound.threadStep(index, 'lights');
  }

  get home(): number { return this.herd.homeCount; }
  get life(): number { return this.home / TOTAL; }
  get finished(): boolean { return this.progress.has('finale'); }
  get ribbonReady(): boolean { return this.progress.has('seen:fennel.all') && !this.progress.has('ribbon_done'); }
  get introPending(): boolean { return !this.progress.has('seen:mira.intro'); }
  has(flag: string): boolean { return this.progress.has(flag); }

  /** Apply the save without transitions. */
  restore(): void {
    revival.reset();
    revival.addWave(this.world.anchors.balloon.position, LANDING_GLOW, { instant: true });
    this.herd.restoreHome(this.progress.home);
    for (const ring of this.progress.rings) {
      this.lasso.addRing(ring, false);
      const circle = loopCircle(ring, R2);
      revival.addWave(circle.center, Math.min(9, circle.radius + 2.2), { instant: true });
    }
    for (const [count, radius] of FOLD_WAVES) if (this.home >= count) revival.addWave(this.world.anchors.fold.position, radius, { instant: true });
    if (this.progress.has('ribbon_done')) {
      this.ribbon.restore(this.progress.ribbon);
      for (let i = 0; i < 4; i++) this.world.setGate(i, true);
      this.world.setBow(1);
    }
    if (this.finished) this.applyFinale(1);
    this.refreshLife();
  }

  private refreshLife(): void {
    revival.setGlobalLife(Math.min(1, this.life * 0.92 + (this.finished ? 0.08 : 0)));
    this.world.setLife(this.life);
    this.world.setSpindle(this.ribbonReady || this.ribbon.carrying ? 1 : this.progress.has('ribbon_done') ? 0.6 : 0);
  }

  private make(key: Text2Key, target: Vector3 | null, targetName: string | null, values: Record<string, number> = {}): Objective2 {
    return { title: t2(key, values), detail: t2(`${key}.detail` as Text2Key), target, targetName };
  }

  objective(player: Vector3): Objective2 {
    const npc = (id: Npc2Id) => this.npcs.find(n => n.id === id)!;
    if (this.finished || this.finaleRunning) return this.make('obj.done', null, null);
    if (this.ribbon.carrying) {
      if (this.ribbon.allGates) return this.make('obj.ribbon_home', this.world.anchors.spindle.position, t2('spindle'));
      // the nearest arch not yet passed
      let best = -1, distance = Infinity;
      this.world.anchors.gates.forEach((gate, i) => {
        if (this.ribbon.passed[i]) return;
        const d = gate.position.distanceTo(player);
        if (d < distance) { distance = d; best = i; }
      });
      return this.make('obj.ribbon', best >= 0 ? this.world.anchors.gates[best].position : null, t2('gate'), { count: this.ribbon.gatesPassed });
    }
    if (this.ribbonReady) return this.make('obj.ribbon_pick', this.world.anchors.spindle.position, t2('spindle'));
    const marshmallow = this.herd.get('marshmallow');
    if (marshmallow.wild) return this.make('obj.tutorial', marshmallow.position, t2('sheep.marshmallow'));
    if (!this.progress.has('seen:nell.meet')) return this.make('obj.meet', npc('nell').position, t2('name.nell'));
    if (this.herd.wildCount > 0) {
      const nearest = this.herd.nearestWild(player);
      return this.make('obj.gather', nearest?.position ?? null, nearest ? t2(`sheep.${nearest.id}` as Text2Key) : null, { count: this.home });
    }
    if (this.herd.sheep.some(s => s.state === 'flying')) return this.make('obj.gather', this.world.anchors.fold.position, t2('name.nell'), { count: this.home });
    return this.make('obj.fennel', npc('fennel').position, t2('name.fennel'));
  }

  private dialogueKey(id: Npc2Id): Text2Key {
    const done = this.finished;
    const all = this.home >= TOTAL;
    switch (id) {
      case 'mira':
        if (!this.progress.has('seen:mira.intro')) return 'mira.intro';
        if (done) return 'mira.final';
        if (this.herd.get('marshmallow').wild) return 'mira.tutorial';
        if (!this.progress.has('seen:mira.after_first')) return 'mira.after_first';
        return 'mira.idle';
      case 'nell':
        if (done) return 'nell.final';
        if (this.herd.get('marshmallow').wild) return 'nell.before';
        if (!this.progress.has('seen:nell.meet')) return 'nell.meet';
        if (all) return 'nell.all';
        return 'nell.progress';
      case 'fennel':
        if (done) return 'fennel.final';
        if (all) return this.progress.has('seen:fennel.all') ? 'fennel.ribbon' : 'fennel.all';
        return this.home >= 6 ? 'fennel.half' : 'fennel.before';
      case 'button':
        return done ? 'button.final' : 'button.idle';
    }
  }

  dialogue(id: Npc2Id): { key: Text2Key; name: () => string; lines: () => string[]; voice: Voice } {
    const key = this.dialogueKey(id);
    return { key, name: () => t2(`name.${id}` as Text2Key), lines: () => key === 'nell.progress' ? t2(key, { count: this.home }).split('|') : lines2(key), voice: VOICES[id] };
  }

  markSeen(key: Text2Key): void {
    this.progress.flag(`seen:${key}`);
    if (key === 'fennel.all') { this.refreshLife(); this.ui.showNotice(() => t2('obj.ribbon_pick'), 4); }
    this.onChange();
  }

  hasNews(id: Npc2Id): boolean {
    if (id === 'button') return false;
    const key = this.dialogueKey(id);
    if (key === 'mira.tutorial' || key === 'mira.idle' || key === 'nell.progress' || key === 'fennel.ribbon') return false;
    return !this.progress.has(`seen:${key}`);
  }

  /** A lasso closed: catch every wild sheep inside it. */
  closed(loop: ClosedLoop, time: number): Sheep[] {
    const caught = this.herd.sheep.filter(sheep => sheep.wild && loop.contains(sheep.position));
    if (!caught.length) {
      this.ui.showNotice(() => t2('notice.empty'), 2.8);
      this.lasso.fadeLast();
      return caught;
    }
    caught.forEach((sheep, i) => this.after(i * 0.15, () => { this.herd.capture(sheep, time + i * 0.15); this.sound2.pop(i); this.sound2.bleat(1.25, 0, 1); }));
    // saved at once: a reload mid-flight finds them already in the fold
    this.progress.bringHome(caught.map(sheep => sheep.id), this.lasso.lastRing());
    revival.addWave(loop.center.clone().multiplyScalar(R2), Math.min(9, loop.radius + 2.2));
    this.ui.burst(loop.center.clone().multiplyScalar(this.world.sampleRadius(loop.center)), LASSO_COLOR);
    this.sound.connect('voice');
    this.after(0.35, () => this.sound.revive());
    if (caught.length > 1) this.ui.showNotice(() => t2('notice.caught_many', { count: caught.length }), 3.5);
    else this.ui.showNotice(() => t2('notice.caught', { name: t2(`sheep.${caught[0].id}` as Text2Key) }), 3.5);
    this.onChange();
    return caught;
  }

  private landed(sheep: Sheep): void {
    this.progress.bringHome([sheep.id], null);
    const count = this.home;
    this.sound2.bleat(1.1, 0, 0.8);
    this.ui.burst(sheep.position.clone(), '#ffffff');
    this.ui.showNotice(() => t2('notice.home', { name: t2(`sheep.${sheep.id}` as Text2Key), count }), 3);
    for (const [threshold, radius] of FOLD_WAVES) if (count === threshold) revival.addWave(this.world.anchors.fold.position, radius, { seconds: 3 });
    for (const npc of this.npcs) if (npc.id === 'nell' || (npc.id === 'fennel' && count % 3 === 0)) npc.perform('cheer', 2);
    for (const other of this.herd.sheep) if (other.state === 'home' && other !== sheep) other.bleatFlash = 0;
    if (count >= TOTAL) this.after(1.5, () => this.ui.showNotice(() => t2('obj.fennel'), 4));
    this.refreshLife();
    this.onChange();
  }

  pickRibbon(): void {
    this.ribbon.begin(this.world.anchors.spindle.position.clone().addScaledVector(this.world.anchors.spindle.normal, 0.9), this.world.anchors.spindle.normal);
    this.sound.threadPickup();
    this.refreshLife();
    this.onChange();
  }

  reelRibbon(): void {
    this.ribbon.cancel();
    for (let i = 0; i < 4; i++) this.world.setGate(i, false);
    this.sound.threadReel();
    this.ui.showNotice(() => t2('notice.ribbon_reeled'), 3);
    this.refreshLife();
    this.onChange();
  }

  private gate(index: number): void {
    this.world.setGate(index, true);
    this.sound2.chime(this.ribbon.gatesPassed - 1);
    this.ui.burst(this.world.anchors.gates[index].position.clone().addScaledVector(this.world.anchors.gates[index].normal, 2.2), RIBBON_COLOR);
    this.ui.showNotice(() => t2('notice.gate', { count: this.ribbon.gatesPassed }), 2.5);
    this.onChange();
  }

  /** Back at the spindle with every arch passed: the planet is tied. */
  closeRibbon(): void {
    const spindle = this.world.anchors.spindle;
    this.ribbon.finish(spindle.position.clone().addScaledVector(spindle.normal, 0.9));
    this.progress.setRibbon(this.ribbon.chunks);
    this.progress.flag('ribbon_done');
    this.sound.connect('power');
    this.after(0.3, () => this.sound.revive());
    this.ui.burst(spindle.position.clone().addScaledVector(spindle.normal, 1.5), RIBBON_COLOR);
    this.refreshLife();
    this.onChange();
    this.after(1.2, () => this.startFinale());
  }

  private startFinale(): void {
    if (this.finaleRunning) return;
    this.finaleRunning = true;
    revival.addWave(this.world.anchors.spindle.position, 60, { seconds: 7 });
    this.sound.chapterComplete();
    this.ui.playFinale();
    for (const npc of this.npcs) npc.perform('cheer', 4);
    this.after(2.5, () => this.ui.showCaption(() => t2('final.1'), 5));
    this.after(10, () => this.ui.showCaption(() => t2('final.2'), 4.5));
    this.after(15, () => { this.progress.flag('finale'); this.refreshLife(); this.ui.showChapterEnd(); this.onChange(); });
  }

  private applyFinale(amount: number): void {
    this.finaleAmount = amount;
    this.world.setFinale(amount);
    this.world.setBow(Math.min(1, amount * 1.6));
    if (amount >= 1) revival.addWave(this.world.anchors.spindle.position, 60, { instant: true });
  }

  after(seconds: number, run: () => void): void { this.pending.push({ at: this.clock + seconds, run }); }

  update(dt: number): void {
    this.clock += dt;
    if (this.finaleRunning && this.finaleAmount < 1) this.applyFinale(Math.min(1, this.finaleAmount + dt / 8));
    const due = this.pending.filter(item => item.at <= this.clock);
    if (due.length) {
      this.pending = this.pending.filter(item => item.at > this.clock);
      for (const item of due) item.run();
    }
  }
}

export const FOLD_CENTER = () => dir(FOLD.lat, FOLD.lon);
export type { SheepId };
