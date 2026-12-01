import type { GameSound } from '../audio';
import type { AudioEngine, Graph } from '../audio/engine';

/** Chapter-two sounds on top of the shared GameSound bus: sheep bleats (a
 * quavering, formant-filtered saw), the mushroom boing, arch chimes and the
 * little "pop" of a sheep's bow. Everything is synthesized; failures are silent. */

export class Sound2 {
  constructor(private readonly sound: GameSound) {}

  private graph(): Graph | null {
    try { return (this.sound as unknown as { engine: AudioEngine }).engine.live(); } catch { return null; }
  }

  private out(g: Graph, node: AudioNode, pan: number, wet = 0.15): void {
    let tail: AudioNode = node;
    if (typeof g.ctx.createStereoPanner === 'function') {
      const panner = g.ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      tail.connect(panner); tail = panner;
    }
    tail.connect(g.sfx.input);
    if (wet > 0) { const send = g.ctx.createGain(); send.gain.value = wet; tail.connect(send).connect(g.reverbIn); }
  }

  /** "Baa": pitch ~1 normal, >1 lambs and frights, <1 sleepy. */
  bleat(pitch = 1, pan = 0, level = 1): void {
    const g = this.graph();
    if (!g) return;
    try {
      const ctx = g.ctx, t = ctx.currentTime + 0.01;
      const f0 = 290 * pitch * (0.95 + Math.random() * 0.1);
      const duration = 0.55 + Math.random() * 0.25;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f0 * 1.06, t);
      osc.frequency.linearRampToValueAtTime(f0, t + 0.12);
      osc.frequency.linearRampToValueAtTime(f0 * 0.93, t + duration);
      // the quaver: fast vibrato and tremolo
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 7.5 + Math.random() * 2;
      const vibrato = ctx.createGain(); vibrato.gain.value = f0 * 0.035;
      lfo.connect(vibrato).connect(osc.frequency);
      const formantA = ctx.createBiquadFilter(); formantA.type = 'bandpass'; formantA.frequency.value = 850 * Math.sqrt(pitch); formantA.Q.value = 2.2;
      const formantB = ctx.createBiquadFilter(); formantB.type = 'bandpass'; formantB.frequency.value = 2100 * Math.sqrt(pitch); formantB.Q.value = 3;
      const mix = ctx.createGain(); mix.gain.value = 1;
      osc.connect(formantA).connect(mix);
      osc.connect(formantB).connect(mix);
      const tremolo = ctx.createGain(); tremolo.gain.value = 0.75;
      const tremoloDepth = ctx.createGain(); tremoloDepth.gain.value = 0.25;
      lfo.connect(tremoloDepth).connect(tremolo.gain);
      const env = ctx.createGain();
      const peak = 0.22 * level;
      env.gain.setValueAtTime(0.0001, t);
      env.gain.exponentialRampToValueAtTime(peak, t + 0.05);
      env.gain.setValueAtTime(peak, t + duration * 0.6);
      env.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      mix.connect(tremolo).connect(env);
      this.out(g, env, pan, 0.12);
      osc.start(t); lfo.start(t);
      osc.stop(t + duration + 0.05); lfo.stop(t + duration + 0.05);
      osc.onended = () => { for (const node of [osc, lfo, vibrato, formantA, formantB, mix, tremolo, tremoloDepth, env]) node.disconnect(); };
    } catch { /* audio must never break the game */ }
  }

  private tone(freq: number, to: number, duration: number, gain: number, type: OscillatorType = 'sine', pan = 0, delay = 0, wet = 0.2): void {
    const g = this.graph();
    if (!g) return;
    try {
      const ctx = g.ctx, t = ctx.currentTime + 0.01 + delay;
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + duration * 0.8);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.exponentialRampToValueAtTime(gain, t + 0.015);
      env.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      osc.connect(env);
      this.out(g, env, pan, wet);
      osc.start(t); osc.stop(t + duration + 0.05);
      osc.onended = () => { osc.disconnect(); env.disconnect(); };
    } catch { /* silent */ }
  }

  /** Mushroom trampoline. */
  boing(): void {
    this.tone(140, 520, 0.42, 0.3, 'sine');
    this.tone(280, 1040, 0.3, 0.08, 'triangle', 0, 0.02);
  }

  /** A sheep is tied with its bow and lifts off. */
  pop(index = 0): void {
    const base = 660 * Math.pow(2, (index % 5) * 2 / 12);
    this.tone(base, base * 1.5, 0.22, 0.12, 'triangle');
    this.tone(base * 1.5, base * 2, 0.3, 0.08, 'sine', 0, 0.08);
  }

  /** Passing a ribbon arch: a rising chime per arch. */
  chime(index: number): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const f = notes[index % notes.length];
    this.tone(f, f, 1.2, 0.14, 'sine', 0, 0, 0.45);
    this.tone(f * 2, f * 2, 0.8, 0.05, 'sine', 0, 0.05, 0.45);
  }

  /** The stake goes into the ground. */
  stake(): void { this.tone(220, 110, 0.18, 0.18, 'triangle'); }
}
