# 毛线星球 · Yarn Planet

[![Yarn Planet: a pencil-sketch planet woven with colored thread](public/og.jpg)](https://yarn.ynot.games/)

A small-planet walking game in the browser. Carry a big spool across a pencil-sketch planet; the
thread follows the path you actually walk. Plug it into the lighthouse, the waterwheel or the lanterns
on the old street, and color floods back into the sketch. You may meet other players and wave with a
few preset greetings. When you finish the chapter, your walk stays on the planet as one colored thread
among everyone else's.

- **Play:** https://yarn.ynot.games/ (desktop and phone, no install)
- **Trailer:** [YouTube](https://www.youtube.com/watch?v=EATwc16lWoM) · [Bilibili](https://www.bilibili.com/video/BV1xnJo69EHs/) · 1080p files in [Releases](https://github.com/makerjackie/yarn-planet/releases)
- **Languages:** 简体中文 · 繁體中文 · English · 日本語 · 한국어

一个在浏览器里玩的小星球散步游戏。背着大线轴在铅笔速写的小星球上走，线会铺在你实际走过的路上；把线接到灯塔、水车和老街的灯串上，颜色就像水彩一样晕开。路上可能遇到别的玩家，可以用预设短句打招呼。走完第一章，你走过的路会作为一根彩线留在星球上，和大家的线缠在一起。

## How it was made · 制作方式

- Everything on screen is generated in code: geometry, characters, animation, shaders and sound.
  There are no imported art or audio assets.
- Rendering uses [three.js](https://threejs.org/): toon shading with ink outlines, plus a "revival" wave
  that turns the paper sketch into color.
- Online features run on a Cloudflare Worker with one Durable Object class (`worker/index.ts`).
- The game was built with AI. Claude Opus 5.5 (in Claude Code) did most of the planning, coding and
  integration. Claude Sonnet 5.5 subagents wrote five modules of the first version, and DeepSeek handled
  a few small follow-ups.
- The first playable version took one evening (about 3.6 hours). Polish, online play and the trailer
  added up to about 11 hours over 5 days.
- That work happened in a private repository; this public repository starts from a cleaned snapshot.

所有画面、角色、动画和声音都由代码生成，没有导入任何美术或音频素材。主要由 Claude Opus 5.5 规划和编写。第一版用了一个晚上（约 3.6 小时），前后 5 天累计约 11 小时。

## Run it

```bash
npm ci
npm run dev        # http://127.0.0.1:4173
npm test
npm run build      # type-check + production bundle in dist/
```

Online play needs the Worker. Run `npx wrangler dev` and open the game with
`?online=http://127.0.0.1:8787`. To deploy your own copy, change `name` and `routes` in
`wrangler.jsonc`, then run `npm run deploy`.

## Code map

| Path | What |
|---|---|
| `src/main.ts` | Wiring: loop, input, camera, chapter director, online |
| `src/chapter/` | Chapter data (ids, coordinates, copy) and the director |
| `src/physics.ts`, `src/sphere.ts`, `src/camera.ts`, `src/player.ts` | Capsule physics on a sphere, transported headings, collision-aware follow camera |
| `src/world/`, `src/character/`, `src/residents/` | The planet, buildings, props and characters, all built from primitives |
| `src/thread/` | The thread you lay: path recording, sag and tension, cord mesh, sockets |
| `src/art/`, `src/render.ts`, `src/sky.ts`, `src/fx/` | Toon materials, outlines, paper-to-color revival, sky, effects |
| `src/audio/` | Synthesized sound and character babble (Web Audio) |
| `src/net/`, `worker/` | Presence, greetings and stored walks (client and Worker) |
| `src/ui*`, `src/locales/` | Interface and the five languages |
| `scripts/promo/` | The trailer pipeline (frame-exact capture → ffmpeg), see its README |
| `docs/DESIGN.md` | Design notes (Chinese) |

## Online play and privacy

- **Presence:** while you play, the game shares your position and facing with the other players in
  your room (up to 24 per room). It does not send a name or account.
- **Greetings:** only preset greeting ids travel; there is no free-text chat.
- **Stored walks:** a finished walk is uploaded as quantized points on the planet's surface.
- **Rate limit:** uploads are limited per day by a salted hash of the IP address. That counter is
  deleted after about two days.

## License

The code is released under the [MIT License](LICENSE). Third-party code and its licenses are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The trailer's music (“Carefree” by Kevin MacLeod,
CC BY 4.0) is not part of this repository.

The MIT license covers the code. It does not grant use of the names “Yarn Planet”, “毛线星球” or
“Maker Jackie” as a brand. If you publish a modified version, please give it your own name.

Inspired by small-planet games such as [Messenger](https://messenger.abeto.co/) by abeto. This
project contains no assets or code from that game.

Made by **Maker Jackie**（全网同名）.
