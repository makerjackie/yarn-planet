# Build your own small planet with AI: the prompt and what we learned

[中文](build-your-own.md) · [Making-of article](making-of.en.md)

The first version of Yarn Planet was built in one evening. Claude Opus 5.5 wrote most of the code. I set the
direction, played the builds and gave feedback. The prompt below packs what worked for us (tech stack, how
the work was split, how it was verified) into one kickoff brief. Fill in your own idea and give it to an AI
coding tool that can edit files and run commands: Claude Code, Codex, Cursor and the like.

It won't produce a finished game in one go. It should save the AI from the detours we took, and get you to
"it plays, now let's polish" faster.

## The prompt

Replace the 【…】 parts with your own idea; keep the rest as it is.

```text
You are a senior game developer and tech lead. We are building an original "small planet" browser game: the player roams freely around a tiny planet they can walk all the way around, in a low-poly cartoon style, playable in desktop and phone browsers with no install.

## My idea
- Core verb (the one thing the player keeps doing): 【e.g. carry a spool; the path you walk becomes a colored thread】
- A visual hook anyone gets at a glance: 【e.g. unconnected areas are a pencil sketch; connecting floods them with watercolor】
- World and mood: 【e.g. a quiet, warm, slightly funny seaside town】
- Chapter 1 scope: one small planet, 3 districts, 8–10 goals, 15–20 minutes to finish
- Languages: 【e.g. English, 简体中文】
- Games I love: 【list a few】. Borrow the feeling only; never copy their assets, code, characters or story.

## How we work
1. Don't write code yet. Discuss the theme with me: is it a reskin of another game? Would players anywhere understand it without words, and want to share it? Give me 2–3 directions with your recommendation and wait for my decision.
2. Write docs/DESIGN.md: a one-sentence pitch, 3–4 design pillars, art direction (palette as hex values), planet layout (every district and key object as latitude/longitude), core rules, a chapter-1 goal table, a cast table, and the tone of sound and text. Show it to me.
3. Write src/contracts.ts with module boundaries and factory signatures, then split the work by folder into parallel workstreams: world, characters and residents, core mechanic, look and effects, UI/text/audio. If you can spawn subagents, give each one folder in its own git worktree; you integrate and polish.
4. Make chapter 1 playable start to finish first, then polish. End every round with screenshots, test results and what you are unsure about.

## Technical requirements
- TypeScript + Vite + three.js; three-mesh-bvh for collision queries. Deployable as Cloudflare Workers static assets.
- The planet center stays at (0,0,0) and gravity points to it. Land radius and sea radius are constants.
- The player is a capsule with real 3D collision against the full collider mesh. Fixed-step physics (60 Hz), interpolated for rendering. Keep the physics pose and the render pose separate; the character and the camera both use the render pose.
- Parallel-transport the heading across the sphere so it never twists after walking around. Camera right = forward × surface normal.
- Follow camera: drag to orbit, wheel to zoom; the boom shortens on collision; over low clutter it rises instead of ducking behind it; in conversations it picks a view that shows the other character's face.
- Build every model in code from primitives (boxes, cylinders, cones, icosahedra, extrusions); no imported models or textures. Toon lighting + post-process outlines + one palette turn "simple" into a style. Use InstancedMesh for repeats and merge static geometry.
- Performance budget: < 250 draw calls and < 500k triangles on desktop; playable on phones.
- All sound is synthesized live with Web Audio: effects, ambience and a babble voice for characters, behind one sound interface.
- All UI and story text lives in language tables, never hard-coded. Saves go to localStorage.
- Controls: WASD/arrows to walk, Shift to run, Space to jump, E to interact, drag to look; a touch joystick and buttons on phones.

## Verification (every step)
- npm test (unit tests for sphere math, rules and text tables) and npm run build must pass.
- Check the look with Playwright screenshots at desktop and phone sizes.
- Write a playtest script that finishes the chapter with ordinary keys only: plan routes offline on a nav grid, then press only WASD and E in the browser. Debug teleports and forced completion are for checking visuals, never proof that the game can be finished.

## Originality and licenses
- Never use or load another game's assets or code. Third-party code only under permissive licenses such as MIT, listed in THIRD_PARTY_NOTICES.md.
- Name your inspirations in the in-game credits.
```

### After chapter 1 plays, you can add

```text
Add minimal online play: one Cloudflare Durable Object (WebSocket hibernation), up to 24 players per room, syncing position and facing only.
Players can only send a few preset greetings, no free text. When a player finishes, upload their walk as quantized points; the server checks
point count, step length and height, rate-limits per day, and the title screen shows everyone's walks.
```

```text
Make a trailer under 30 seconds: replace requestAnimationFrame and performance.now with a virtual clock so the game advances exactly
1/60 s per captured frame; record 4K frame sequences with Playwright; render captions as transparent PNGs; cut, caption and mix
music and effects with ffmpeg from a JSON timeline.
```

## What we learned

1. **Discuss the theme before writing code.** Our first proposal was still about delivering letters, which was a reskin. One question, "would players worldwide really care?", turned it into "the path you walk is the thread".
2. **One verb plus one image anyone gets at a glance.** "Connect the thread and color floods out like watercolor" was in the design doc on day one and became the most useful shot in the trailer.
3. **Design doc and module contracts first, then go parallel.** Five Sonnet subagents each owned a folder, and Opus planned and integrated. Chapter 1 was playable start to finish in one evening.
4. **Build everything in code.** No asset licensing issues, and one consistent style. Outlines and flat color make simple geometry look intentional.
5. **Playable is not stunning.** After the first version I found it mediocre. What made it stand out was a social idea: every player's walk stays on the same planet. We checked the look with simulated routes first, and wherever simulated data appears we say so.
6. **The camera takes the most time.** Faces blocked in conversations, the camera ducking behind stairs and rocks, walls pinching the view: each one was fixed shot by shot.
7. **Look at the real thing, frame by frame.** While filming the trailer we noticed the window shutters had never animated in live play: that module's update was never registered. Every unit test passed; it still didn't move.
8. **Keep online play small and safe.** Positions and preset greetings only, no typing. One Durable Object is enough and costs very little.
9. **Trailer: lead with the most beautiful shot.** Cut scenes that need backstory. Don't stamp "illustrative" on the picture; say it in the caption ("After many travelers pass through, this is what the planet becomes") and in the description. No platform names on screen.
10. **Give each tool the job it is good at.** Opus planned and integrated, Sonnet subagents wrote modules, DeepSeek did small chores, Gemini drafted the release copy, and the yixiaoer CLI published to five platforms at once.
11. **People bring the taste; AI handles the details.** I said what felt wrong and what feeling I wanted, then let the AI decide how to change it and judged the result.
12. **Audit before open-sourcing.** We compared our code against the project we had studied, removed reference material, listed third-party licenses and shipped the dependencies' license texts with the game.
