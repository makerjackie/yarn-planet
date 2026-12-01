#!/usr/bin/env node
// Chapter-two playtest: drives the courier with joystick-style input (the same
// `ui.input` the on-screen joystick writes) to walk real loops around sheep.
//   node scripts/chapter2-playtest.mjs --out /tmp/ch2 [--headed] [--steps tutorial,flock,...]
// Needs `npm run dev`. Prints the DEV game state after each scenario.
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const out = resolve(option('out', 'release/ch2'));
const url = option('url', 'http://127.0.0.1:4173/chapter2/');
const scenarios = option('steps', 'tutorial').split(',');
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ headless: !args.includes('--headed'), args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
const logs = [];
page.on('console', m => { if (['error', 'warning'].includes(m.type())) logs.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', e => logs.push(`pageerror: ${e.message}`));
await page.addInitScript(() => { if (!sessionStorage.getItem('__init')) { localStorage.clear(); localStorage.setItem('unspool:language:v1', 'zh'); sessionStorage.setItem('__init', '1'); } });
await page.goto(url);
await page.waitForFunction(() => { const b = document.querySelector('.begin-button'); return b && !b.disabled; }, null, { timeout: 90_000 });
await page.click('.begin-button');
const state = async () => JSON.parse(await page.locator('#world').getAttribute('data-game-state') ?? 'null');
const shot = async name => { await page.screenshot({ path: resolve(out, `${name}.png`) }); console.log('shot', name); };
const closeDialogues = async () => {
  for (let i = 0; i < 12; i++) {
    const s = await state();
    if (!s?.dialogueOpen) return;
    await page.keyboard.press('Enter'); await page.waitForTimeout(350);
  }
};
// Steer: each frame set the joystick toward a world-space point (camera-relative, like a real stick).
const steer = (target, seconds, sprint = false, stop = 0.12) => page.evaluate(async ([target, seconds, sprint, stop]) => {
  const d = window.__ch2Debug;
  const end = performance.now() + seconds * 1000;
  while (performance.now() < end) {
    const p = d.player.position, n = d.player.normal;
    const t = { x: target[0] - p.x, y: target[1] - p.y, z: target[2] - p.z };
    const along = t.x * n.x + t.y * n.y + t.z * n.z;
    t.x -= n.x * along; t.y -= n.y * along; t.z -= n.z * along;
    const len = Math.hypot(t.x, t.y, t.z);
    if (len < stop) break;
    const f = d.follow.forward;
    const r = { x: f.y * n.z - f.z * n.y, y: f.z * n.x - f.x * n.z, z: f.x * n.y - f.y * n.x };
    const rl = Math.hypot(r.x, r.y, r.z);
    d.ui.input.y = (t.x * f.x + t.y * f.y + t.z * f.z) / len;
    d.ui.input.x = (t.x * r.x + t.y * r.y + t.z * r.z) / len / rl;
    d.ui.input.sprint = sprint;
    await new Promise(r => requestAnimationFrame(r));
  }
  d.ui.input.x = 0; d.ui.input.y = 0; d.ui.input.sprint = false;
}, [target, seconds, sprint, stop]);
/** Walk a circle of `radius` around a world point (in the tangent plane), starting where we stand. */
const circle = (center, radius, turns = 1.15, sprint = false) => page.evaluate(async ([center, radius, turns, sprint]) => {
  const d = window.__ch2Debug;
  const c = new d.player.position.constructor(...center);
  const n = c.clone().normalize();
  const start = d.player.position.clone().sub(c); start.addScaledVector(n, -start.dot(n)).normalize();
  const side = n.clone().cross(start).normalize();
  const steps = 64 * turns;
  for (let i = 1; i <= steps; i++) {
    const a = i / 64 * Math.PI * 2;
    const goal = c.clone().addScaledVector(start, Math.cos(a) * radius).addScaledVector(side, Math.sin(a) * radius);
    for (let k = 0; k < 40; k++) {
      const p = d.player.position, up = d.player.normal;
      const t = goal.clone().sub(p); t.addScaledVector(up, -t.dot(up));
      if (t.length() < 0.25) break;
      t.normalize();
      const f = d.follow.forward, r = f.clone().cross(up).normalize();
      d.ui.input.y = t.dot(f); d.ui.input.x = t.dot(r); d.ui.input.sprint = sprint;
      await new Promise(res => requestAnimationFrame(res));
    }
    const s = JSON.parse(document.querySelector('#world').dataset.gameState);
    if (!s.lasso) break;
  }
  d.ui.input.x = 0; d.ui.input.y = 0; d.ui.input.sprint = false;
}, [center, radius, turns, sprint]);
const sheepPos = async id => (await state()).sheep.find(s => s.id === id).position;
const report = async label => { const s = await state(); console.log(label, JSON.stringify({ home: s.home, wild: s.wild, rings: s.rings, lasso: s.lasso, objective: s.objective, action: s.action, fps: s.fps, calls: s.renderStats?.calls, tris: s.renderStats?.triangles, flying: s.sheep.filter(x => x.state === 'flying').map(x => x.id) })); };

await page.waitForTimeout(5500);
await closeDialogues();
for (const scenario of scenarios) {
  if (scenario === 'tutorial') {
    const target = await sheepPos('marshmallow');
    await steer(target, 4, false, 1.4);
    await report('near marshmallow');
    await shot('tutorial-near');
    await page.keyboard.press('e');
    await page.waitForTimeout(200);
    await report('after E');
    await circle(target, 1.5);
    await page.waitForTimeout(300);
    await report('after loop');
    await shot('tutorial-caught');
    await page.waitForTimeout(5000);
    await report('landed');
    await shot('tutorial-landed');
  } else if (scenario.startsWith('wait')) {
    await page.waitForTimeout(Number(scenario.slice(4)) || 1000);
  } else if (scenario.startsWith('press:')) {
    await page.keyboard.press(scenario.slice(6));
    await page.waitForTimeout(600);
  } else if (scenario.startsWith('shot')) {
    await shot(scenario.slice(5) || 'frame');
  } else if (scenario.startsWith('tp:')) {
    const [lat, lon] = scenario.slice(3).split('/').map(Number);
    await page.evaluate(([lat, lon]) => window.__ch2Debug.teleport(lat, lon), [lat, lon]);
    await page.waitForTimeout(800);
  } else if (scenario.startsWith('lasso:')) {
    const [id, radius] = scenario.slice(6).split('/');
    const target = await sheepPos(id);
    await page.keyboard.press('e');
    await circle(target, Number(radius) || 1.6, 1.25, false);
    await page.waitForTimeout(400);
    await report(`lasso ${id}`);
  } else if (scenario === 'mesa') {
    await page.evaluate(() => window.__ch2Debug.teleport(1.2, 112.8, -18, 118));
    await page.waitForTimeout(800);
    const mush = await page.evaluate(() => window.__ch2Debug.world.bouncers[0].top.toArray());
    await steer(mush, 3, false, 0.15);
    const top = await page.evaluate(() => window.__ch2Debug.world.anchors.sheep.pudding.position.toArray());
    await steer(top, 2.5, false, 0.9);
    await page.waitForTimeout(600);
    const s = await state();
    console.log('mesa radius', Math.hypot(...s.position).toFixed(2), 'pudding radius', Math.hypot(...top).toFixed(2));
    await shot('mesa');
  } else if (scenario === 'catchall') {
    await page.evaluate(() => window.__ch2Debug.catchAll());
    await page.waitForTimeout(8000);
    await report('catchall');
  } else if (scenario.startsWith('talk:')) {
    await page.evaluate(id => window.__ch2Debug.talk(id), scenario.slice(5));
    await page.waitForTimeout(600);
    await shot(`talk-${scenario.slice(5)}`);
    await closeDialogues();
    await report(`talked ${scenario.slice(5)}`);
  } else if (scenario === 'ribbon') {
    const spindle = await page.evaluate(() => window.__ch2Debug.world.anchors.spindle.position.toArray());
    await page.evaluate(() => window.__ch2Debug.teleport(46.6, 101.5));
    await page.waitForTimeout(600);
    await steer(spindle, 8, false, 1.0);
    await report('at spindle');
    console.log('spindle distance', await page.evaluate(() => { const d = window.__ch2Debug; return d.player.position.distanceTo(d.world.anchors.spindle.position); }));
    await shot('at-spindle');
    await page.keyboard.press('e');
    await page.waitForTimeout(300);
    await report('picked');
    for (let i = 1; i <= 36; i++) {
      const point = await page.evaluate(t => window.__ch2Debug.ribbonPoint(t), i / 36 * Math.PI * 2);
      await steer(point, 6, true, 0.5);
      if (i % 9 === 0) { await report(`ribbon ${i}`); await shot(`ribbon-${i}`); }
    }
    await steer(spindle, 6, true, 1.0);
    await report('back at spindle');
    await page.keyboard.press('e');
    await page.waitForTimeout(3000);
    await shot('finale-1');
    await page.waitForTimeout(6000);
    await shot('finale-2');
    await page.waitForTimeout(9000);
    await shot('finale-card');
    await report('finale');
    await page.click('.chapter-postcard');
    await page.waitForTimeout(3500);
    await shot('postcard');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    await page.keyboard.press('j');
    await page.waitForTimeout(600);
    await shot('journal');
  } else if (scenario.startsWith('goto:')) {
    const id = scenario.slice(5);
    await steer(await sheepPos(id), 12, false, 3.3);
    await report(`goto ${id}`);
  }
}
await writeFile(resolve(out, 'state.json'), JSON.stringify({ state: await state(), logs }, null, 2));
console.log('logs', logs.slice(0, 10));
await browser.close();
