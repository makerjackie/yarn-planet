#!/usr/bin/env node
// Chapter-two share image: the finished Tuft Planet (golden thread, bow, a full
// fold) on the title backdrop, rendered at 2x and saved as 1200x630 by the caller.
//   node scripts/chapter2-og.mjs --out /tmp/og.png [--lang en] [--view lat,lon,scale] [--night 0..1]
// The shipped public/chapter2/og.jpg: --view 55,60,2.6 --night 0.5, downscaled to 1200x630 (sips -Z 1200), JPEG q86.
// Needs `npm run dev` (uses the DEV-only __ch2Debug hooks).
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const out = option('out', 'release/og-chapter2.png');
const lang = option('lang', 'zh');
const [lat, lon, scale] = option('view', '55,60,2.6').split(',').map(Number);
const night = Number(option('night', '0.5'));

const SAVE = {
  version: 1,
  home: ['marshmallow', 'pudding', 'misty', 'dash', 'hopper', 'bean', 'puff', 'fluff', 'tuft', 'shy', 'dumpling', 'pebble'],
  rings: [], flags: ['seen:mira.intro', 'seen:nell.meet', 'seen:fennel.all', 'ribbon_done', 'finale'], ribbon: null, pose: null,
};
const LINES = {
  zh: ['第二章 · 云朵牧场', '绕一圈，把走散的云朵羊带回家。'],
  en: ['Chapter Two · The Cloud Pasture', 'Walk a loop and bring the cloud sheep home.'],
};

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 2 })).newPage();
await page.addInitScript(([save, lang]) => {
  localStorage.clear();
  localStorage.setItem('yarn:chapter2:v1', save);
  localStorage.setItem('unspool:language:v1', lang);
}, [JSON.stringify(SAVE), lang]);
await page.goto('http://127.0.0.1:4173/chapter2/?dpr=2');
await page.waitForFunction(() => { const b = document.querySelector('.begin-button'); return b && !b.disabled; }, null, { timeout: 90_000 });
await page.evaluate(([lat, lon, scale, lines]) => {
  const d = window.__ch2Debug;
  d.titleView(lat, lon, scale);
  for (const [la, lo, r] of [[-1, 29, 1.6], [-46, 66, 1.9], [72, 150, 2.4], [10, -108, 1.8]]) d.ring(la, lo, r);
  for (const selector of ['.intro-actions', '.title-language', '.intro-footer', '.chapter-picker']) document.querySelector(selector)?.setAttribute('hidden', '');
  const subtitle = document.querySelector('.intro-subtitle');
  subtitle.replaceChildren();
  const big = document.createElement('b');
  big.textContent = lines[0];
  big.style.cssText = 'display:block;font-size:30px;letter-spacing:.12em;margin-bottom:6px;color:#ffd3e0';
  subtitle.append(big, lines[1]);
  document.querySelector('.intro-copy').style.marginTop = '18px';
}, [lat, lon, scale, LINES[lang] ?? LINES.en]);
await page.waitForTimeout(4000);
await page.evaluate(night => { window.__ch2Debug.look.uNight.value = night; }, night);
await page.waitForTimeout(300);
await page.screenshot({ path: out, type: out.endsWith('.jpg') ? 'jpeg' : 'png' });
console.log('saved', out);
await browser.close();
