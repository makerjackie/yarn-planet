import '../style.css';
import { Color, DirectionalLight, Group, HemisphereLight, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { Player, type PlayerWorld } from '../player';
import { FollowCamera } from '../camera';
import { CinematicCamera } from '../cinematic';
import { GameUI, snapshotCanvas } from '../ui';
import { GameSound } from '../audio';
import { createInkRenderer } from '../render';
import { AdaptiveQuality } from '../performance';
import { parallelTransport, sphereTangent, turnHeading } from '../sphere';
import { createPlanetLighting } from '../lighting';
import { createPlanetSky } from '../sky';
import { createPlanetShadows } from '../shadows';
import { getLanguage, languageTag, subscribeLanguage } from '../i18n';
import { setCopyOverride } from '../ui-copy';
import { revival, revivalUniforms } from '../art/revival';
import { toonShared } from '../art/toon';
import { createBurstSystem } from '../fx/burst';
import { createButterflies } from '../fx/butterflies';
import { createDust, createFireflies } from '../fx/motes';
import { fxUniforms } from '../fx/shared';
import { mountChapterSelect } from '../chapter-select';
import type { ShaderMaterial } from 'three';
import { FOLD, R2, SHEEP, dir, ribbonPoint, type SheepKind } from './data';
import { createWorld2 } from './world';
import { Herd } from './herd';
import { Lasso } from './lasso';
import { Ribbon } from './ribbon';
import { Npc2 } from './npc';
import { Chapter2Progress } from './progress';
import { Director2 } from './director';
import { Sound2 } from './sound';
import { t2, type Text2Key } from './text';

/** Chapter two · The Cloud Pasture. Same engine as chapter one (capsule
 * physics on a sphere, follow camera, ink renderer, paper→color revival),
 * a new planet and a new verb: walk a loop around things to lasso them. */

const params = new URLSearchParams(location.search);

// Interface lines that differ from chapter one.
const OVERRIDES: Record<string, Text2Key> = {
  subtitle: 'ui.subtitle', helpIntro: 'ui.helpIntro', helpInteract: 'ui.helpInteract', helpReel: 'ui.helpReel', helpJournal: 'ui.helpJournal',
  journalOpen: 'ui.journalOpen', journalShortcut: 'ui.journalShortcut', journalTitle: 'ui.journalTitle', journalClose: 'ui.journalClose',
  journalCount: 'ui.journalCount', journalNote: 'ui.journalNote', statusAvailable: 'ui.statusAvailable', statusDone: 'ui.statusDone', statusLocked: 'ui.statusLocked',
  threadsConnected: 'ui.threadsConnected', resetDetail: 'ui.resetDetail', soundDetail: 'ui.soundDetail', waking: 'ui.waking', hintJournal: 'ui.hintJournal',
  chapterStats: 'chapter.stats',
  'ch2:chapter.title': 'chapter.title', 'ch2:chapter.end': 'chapter.end', 'ch2:postcard.save': 'postcard.save', 'ch2:postcard.close': 'postcard.close',
};
setCopyOverride(key => OVERRIDES[key] ? t2(OVERRIDES[key]) : undefined);

function localizePage() {
  document.documentElement.lang = languageTag(getLanguage());
  document.title = t2('pageTitle');
  document.querySelector('meta[name="description"]')?.setAttribute('content', t2('description'));
  document.querySelector('#world canvas')?.setAttribute('aria-label', t2('canvas'));
}
localizePage(); subscribeLanguage(localizePage);

const uiRoot = document.querySelector<HTMLElement>('#ui')!;
// chapter-card and postcard lines come from chapter one's story table: re-point them
const ui = new GameUI(uiRoot);
uiRoot.querySelector('.game-ui')?.classList.add('chapter-two');
uiRoot.querySelectorAll<HTMLElement>('[data-story]').forEach(node => {
  node.dataset.copy = `ch2:${node.dataset.story}`;
  delete node.dataset.story;
  node.textContent = t2(node.dataset.copy.slice(4) as Text2Key);
});
mountChapterSelect(2);
const sound = new GameSound();
const sound2 = new Sound2(sound);
ui.onSound = enabled => sound.setEnabled(enabled);
uiRoot.addEventListener('click', event => { if ((event.target as Element).closest('button')) sound.ui('click'); });
addEventListener('visibilitychange', () => sound.setPaused(document.hidden));

const KIND_ORDER: SheepKind[] = ['dozy', 'skittish', 'flock', 'bouncy', 'hidden', 'mesa', 'rock'];

async function boot() {
  revivalUniforms.uPlanetRadius.value = R2;
  revival.reset();
  const scene = new Scene();
  scene.background = new Color('#e9e4d8');
  const renderer = new WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
  const lowMemory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const recordingDPR = Number(params.get('dpr')) || 0;
  const maximumDPR = recordingDPR || Math.min(devicePixelRatio, lowMemory && lowMemory <= 4 ? 1.15 : 1.5);
  renderer.setPixelRatio(maximumDPR);
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputColorSpace = 'srgb';
  document.querySelector('#world')!.replaceChildren(renderer.domElement);
  renderer.domElement.setAttribute('aria-label', t2('canvas'));
  const camera = new PerspectiveCamera(45, innerWidth / innerHeight, .1, 200);
  scene.add(new HemisphereLight('#fff5df', '#5d7d76', 2));
  const sunlight = new DirectionalLight('#fff0d5', 2.1);
  sunlight.position.copy(toonShared.uLightPosition.value);
  scene.add(sunlight);

  ui.setLoadingProgress(10);
  ui.setLoading(() => t2('loadingExpand'));
  const world = await createWorld2();
  ui.setLoadingProgress(45, () => t2('loadingThread'));
  const sky = createPlanetSky();
  scene.add(world.group, sky.mesh);

  // effects: confetti bursts, butterflies over the fold and flowers, dust, dusk fireflies
  const fx = new Group();
  const burst = createBurstSystem();
  const butterflies = createButterflies([
    { name: 'fold', ground: world.anchors.fold.position.clone(), count: 10, radius: 3.2, altitude: [0.6, 1.6] },
    { name: 'landing', ground: world.anchors.balloon.position.clone(), count: 6, radius: 2.4, altitude: [0.5, 1.4] },
    { name: 'mill', ground: world.anchors.spindle.position.clone(), count: 6, radius: 2.6, altitude: [0.6, 1.8] },
  ]);
  const dust = createDust();
  const fireflies = createFireflies();
  fx.add(burst.group, butterflies.mesh, dust, fireflies);
  scene.add(fx);

  const player = new Player(world as unknown as PlayerWorld, world.spawnNormal.clone());
  scene.add(player.group);
  const follow = new FollowCamera(camera);
  const cinematic = new CinematicCamera();

  const npcs = (['mira', 'nell', 'fennel', 'button'] as const).map(id => new Npc2(id, world.anchors.npcs[id]));
  npcs.forEach(npc => scene.add(npc.group));
  const herd = new Herd(world);
  herd.sheep.forEach(sheep => scene.add(sheep.group));
  const lasso = new Lasso(normal => world.sampleRadius(normal));
  const ribbon = new Ribbon(normal => world.sampleRadius(normal), world.anchors.gates.map(gate => gate.position));
  scene.add(lasso.group, ribbon.group);
  const progress = new Chapter2Progress();
  ui.setLoadingProgress(70, () => t2('loadingPaint'));

  let chapterCardShown = false;
  let cinematicHeld = false;
  let finaleNightTarget = 0;
  let captureRequest: ((frame: HTMLCanvasElement) => void) | null = null;
  let postcardPending = false;
  const restartChapter = () => { progress.restart(); location.reload(); };
  const capturePostcard = () => {
    const deliver = (frame: HTMLCanvasElement) => {
      postcardPending = false;
      sound.ui('shutter');
      void ui.showPostcard(frame, {
        title: t2('postcard.title'),
        date: new Date().toLocaleDateString(languageTag(getLanguage()), { year: 'numeric', month: 'long', day: 'numeric' }),
        colors: [...new Set(herd.sheep.filter(s => s.state !== 'wild').map(s => s.def.wool))].slice(0, 6),
      });
    };
    if (cinematic.active) {
      postcardPending = true;
      const north = new Vector3(0, 1, 0);
      const overview = player.normal.clone().addScaledVector(north, .45).normalize();
      cinematic.play(camera, [{ direction: overview, radius: R2 * 2.7, look: new Vector3(), up: sphereTangent(overview, north) }], [1.6],
        () => { cinematicHeld = true; captureRequest = deliver; });
    } else captureRequest = deliver;
  };
  const chapterEnd = { onPostcard: capturePostcard, onContinue: () => {}, onRestart: restartChapter };

  const playFinale = () => {
    finaleNightTarget = 1;
    const spindle = world.anchors.spindle;
    const up = spindle.normal.clone();
    const pole = new Vector3(0, 1, 0);
    const overview = up.clone().addScaledVector(sphereTangent(up, pole), -0.6).normalize();
    const around = overview.clone().applyAxisAngle(up, Math.PI * 0.9).normalize();
    const close = up.clone().addScaledVector(spindle.forward.clone().negate(), 0.55).addScaledVector(sphereTangent(up, pole), -0.25).normalize();
    cinematic.play(camera, [
      { direction: overview, radius: R2 * 3.1, look: new Vector3(), up: sphereTangent(overview, up) },
      { direction: around, radius: R2 * 3.3, look: new Vector3(), up: sphereTangent(around, up) },
      { direction: close, radius: R2 + 6.5, look: spindle.position.clone().addScaledVector(up, 1.2), up: up.clone() },
    ], [4, 6, 4.5], () => { cinematicHeld = true; });
    world.setBalloonLift(0);
  };

  const director = new Director2(world, herd, lasso, ribbon, npcs, sound, sound2, progress, {
    showNotice: (text, seconds) => ui.showNotice(text, seconds),
    showCaption: (text, seconds) => ui.showCaption(text, seconds),
    showChapterEnd: () => { chapterCardShown = true; ui.showChapterEnd(chapterEnd); },
    playFinale,
    burst: (position, color) => { const n = position.clone().normalize(); burst.trigger(position, n, color, world.sampleRadius(n)); },
  });
  director.restore();
  if (director.finished) { ui.allowPostcards(chapterEnd); }
  ui.setSavedProgress(progress.hasProgress, progress.home.size);

  const lighting = createPlanetLighting(scene, sunlight);
  const shadows = createPlanetShadows(renderer, scene, sunlight);
  const inkRenderer = await createInkRenderer(renderer, scene, camera);
  const initialSunForward = player.forward.clone();
  lighting.reset(player.renderPosition, player.renderNormal, initialSunForward);
  const quality = new AdaptiveQuality(maximumDPR, maximumDPR, recordingDPR || Math.min(.75, maximumDPR));

  /* Title look: dusk-tinted planet in color; the game fades to the paper sketch. */
  const look = { title: 1, finaleNight: 0 };
  const BASE_DUSK = 0.12;
  const applyLook = () => {
    toonShared.uNight.value = Math.max(look.title, look.finaleNight * 0.62);
    revivalUniforms.uForceAlive.value = director.finished ? 0 : look.title;
    const dusk = Math.max(BASE_DUSK, look.title * 0.7, look.finaleNight * 0.62, director.finished ? 0.5 : 0);
    sky.setDusk(dusk); toonShared.uDusk.value = dusk;
    world.setFinale(Math.max(director.finaleAmount, look.title, director.finished ? 1 : 0));
  };
  applyLook();

  let started = false;
  let phase: 'title' | 'arrival' | 'playing' = 'title';
  let time = 0;
  let saveElapsed = 0;
  let frames = 0, frameSeconds = 0, fps = 0, lastEvidence = 0;
  let conversation: Npc2 | undefined;
  let dialogueVoice: ReturnType<typeof director.dialogue>['voice'] | undefined;
  let dialogueCopy: (() => { name: string; lines: string[]; action: string }) | undefined;
  let activeNpc: Npc2 | undefined;
  type Action = { kind: 'talk'; npc: Npc2 } | { kind: 'lasso'; name: string } | { kind: 'pick' } | { kind: 'close' } | { kind: 'wait' } | null;
  let action: Action = null;
  let cheerUntil = 0;
  let bounceCooldown = 0;
  let firstLassoHint = false;

  const refreshObjective = () => {
    const objective = director.objective(player.position);
    ui.setObjective(objective.title, objective.detail);
    const met = progress.has('seen:nell.meet');
    ui.setJournal([...SHEEP].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)).map(def => {
      const sheep = herd.get(def.id);
      return {
        id: def.id, district: t2(`kind.${def.kind}` as Text2Key), title: t2(`sheep.${def.id}` as Text2Key), color: def.wool,
        status: sheep.state !== 'wild' ? 'done' as const : met || def.kind === 'dozy' ? 'available' as const : 'locked' as const,
      };
    }));
    for (const npc of npcs) npc.marker.visible = director.hasNews(npc.id);
    return objective;
  };
  subscribeLanguage(() => {
    refreshObjective();
    ui.setSavedProgress(progress.hasProgress, progress.home.size);
    const copy = dialogueCopy?.();
    if (copy && ui.dialogueOpen) ui.refreshDialogue(copy.name, copy.lines, copy.action);
  });
  director.onChange = () => { refreshObjective(); cheerUntil = time + 1.2; };

  function savePose() {
    if (!started || !player.grounded || ribbon.carrying) return;
    progress.savePose(player.position.toArray() as [number, number, number], player.forward.toArray() as [number, number, number]);
  }
  function resetPlayer(restore: boolean) {
    player.reset(world.spawnNormal);
    player.forward.copy(world.anchors.spawn.forward);
    const saved = restore ? progress.pose : null;
    if (saved) {
      const position = new Vector3().fromArray(saved.position), heading = new Vector3().fromArray(saved.forward);
      if (position.length() > 7 && position.length() < 20 && heading.lengthSq() > .01) {
        const normal = position.clone().normalize();
        const support = player.physics.collision.supportAt(position.clone().addScaledVector(normal, .15), normal, .35);
        if (support && player.physics.collision.penetration(position, normal, player.height, player.physics.radius) < .03) player.restorePose(position, heading);
      }
    }
    follow.reset(player);
    sky.reset(player.renderNormal, player.renderForward);
    lighting.reset(player.renderPosition, player.renderNormal, parallelTransport(initialSunForward, world.spawnNormal, player.renderNormal));
  }
  function endConversation() { conversation = undefined; dialogueVoice = undefined; follow.endConversation(); sound.stopDialogue(); }
  ui.onDialogueClose = canceled => { dialogueCopy = undefined; if (canceled) endConversation(); };
  ui.onDialogueLine = () => sound.ui('paper');

  function talk(npc: Npc2) {
    const dialogue = director.dialogue(npc.id);
    conversation = npc; dialogueVoice = dialogue.voice;
    follow.converse(npc.position, npc.normal, Math.max(0.6, npc.height));
    sound.ui('open');
    const finish = () => { director.markSeen(dialogue.key); endConversation(); refreshObjective(); };
    ui.showDialogue(dialogue.name(), dialogue.lines(), t2('farewell'), finish, finish);
    dialogueCopy = () => ({ name: dialogue.name(), lines: dialogue.lines(), action: t2('farewell') });
  }

  function start(restore = true) {
    started = true; phase = 'arrival';
    resetPlayer(restore); ui.setStarted(); ui.setTransition(true);
    follow.arrive(3); sound.start(); sound.ui('start');
    if (!progress.persistenceAvailable) ui.showNotice(() => t2('saveUnavailable'), 6);
    refreshObjective();
  }
  ui.onStart = () => start();
  ui.onRestart = restartChapter;

  const canTalkTo = (npc: Npc2) => player.physics.collision.hasLineOfSight(
    player.position.clone().addScaledVector(player.normal, player.height * .65), npc.focus,
  );

  ui.onInteract = () => {
    if (!started || phase !== 'playing' || ui.blocked || cinematic.active) return;
    if (!action) return;
    switch (action.kind) {
      case 'talk': talk(action.npc); break;
      case 'lasso':
        lasso.begin(player.position, player.normal);
        sound2.stake(); sound.threadPickup();
        if (!firstLassoHint && herd.homeCount < 2) { firstLassoHint = true; ui.showNotice(() => t2('mira.tutorial').split('|')[1], 4); }
        break;
      case 'pick': director.pickRibbon(); break;
      case 'close': director.closeRibbon(); break;
      case 'wait': ui.showNotice(() => t2('notice.gates_missing'), 3); break;
    }
  };
  ui.onReel = () => {
    if (!started || phase !== 'playing' || ui.blocked) return;
    if (lasso.laying) { lasso.cancel(); sound.threadReel(); ui.showNotice(() => t2('notice.reeled'), 2); }
    else if (ribbon.carrying) director.reelRibbon();
  };

  let dragging = false, pointerX = 0, pointerY = 0;
  renderer.domElement.addEventListener('pointerdown', event => {
    if (!started || ui.blocked || cinematic.active) return;
    dragging = true; pointerX = event.clientX; pointerY = event.clientY; renderer.domElement.setPointerCapture(event.pointerId);
  });
  renderer.domElement.addEventListener('pointermove', event => {
    if (!dragging || ui.blocked) return;
    follow.orbit(event.clientX - pointerX, event.clientY - pointerY); pointerX = event.clientX; pointerY = event.clientY;
  });
  const release = () => { dragging = false; };
  renderer.domElement.addEventListener('pointerup', release);
  renderer.domElement.addEventListener('pointercancel', release);
  addEventListener('blur', release);
  renderer.domElement.addEventListener('wheel', event => { event.preventDefault(); if (started && !ui.blocked) follow.zoom(event.deltaY); }, { passive: false });
  renderer.domElement.addEventListener('contextmenu', event => event.preventDefault());
  const worldHost = document.querySelector<HTMLElement>('#world')!;
  const resize = () => {
    const width = Math.max(1, worldHost.clientWidth), height = Math.max(1, worldHost.clientHeight);
    camera.aspect = width / height;
    camera.fov = camera.aspect >= 1 ? 50 : Math.min(76, 50 / Math.pow(camera.aspect, .55));
    camera.updateProjectionMatrix(); renderer.setSize(width, height); inkRenderer.resize(width, height);
  };
  new ResizeObserver(resize).observe(worldHost); addEventListener('resize', resize); resize();

  // Title: the little planet turning slowly, its balloon side toward us.
  const titleAxis = new Vector3(.15, 1, .1).normalize();
  const titleBase = world.spawnNormal.clone().addScaledVector(new Vector3(0, 1, 0), 0.25).normalize();
  // DEV only (share-image capture): a fixed title view.
  let titleOverride: { direction: Vector3; up: Vector3; scale: number } | null = null;
  const titleCamera = () => {
    if (titleOverride) {
      camera.position.copy(titleOverride.direction).multiplyScalar(R2 * titleOverride.scale);
      camera.up.copy(titleOverride.up.clone().projectOnPlane(titleOverride.direction).normalize()); camera.lookAt(0, 0, 0);
      return;
    }
    const direction = titleBase.clone().applyAxisAngle(titleAxis, Math.sin(time * .07) * .5 + time * 0.02);
    camera.position.copy(direction).multiplyScalar(R2 * (camera.aspect < .8 ? 4.6 : 3.6));
    camera.up.copy(titleAxis.clone().projectOnPlane(direction).normalize()); camera.lookAt(0, 0, 0);
  };
  titleCamera(); world.update(0, 1);
  scene.updateMatrixWorld(true);
  shadows.refresh();
  inkRenderer.refresh();
  await renderer.compileAsync(scene, camera);
  inkRenderer.render(0);
  renderer.getContext().finish();
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  ui.setLoadingProgress(100); ui.setLoading(() => t2('ready'), true);
  refreshObjective();
  renderer.domElement.addEventListener('webglcontextlost', event => {
    event.preventDefault(); savePose(); endConversation(); sound.setPaused(true);
    ui.showError(() => t2('contextLost'), () => location.reload());
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => location.reload());
  addEventListener('pagehide', () => savePose());

  if (import.meta.env.DEV) {
    (window as unknown as { __ch2Debug: unknown }).__ch2Debug = {
      teleport(lat: number, lon: number, faceLat?: number, faceLon?: number) {
        const normal = dir(lat, lon);
        player.reset(normal);
        if (faceLat !== undefined && faceLon !== undefined) player.forward.copy(sphereTangent(player.normal, dir(faceLat, faceLon).sub(normal)));
        follow.reset(player); sky.reset(player.renderNormal, player.renderForward);
      },
      catchAll() { for (const sheep of herd.sheep) if (sheep.wild) { herd.capture(sheep, time); progress.bringHome([sheep.id], null); } },
      catch(id: string) { const sheep = herd.sheep.find(s => s.id === id); if (sheep?.wild) { herd.capture(sheep, time); progress.bringHome([sheep.id], null); } },
      orbit(dx: number, dy: number) { follow.orbit(dx, dy); },
      zoom(delta: number) { follow.zoom(delta); },
      titleView(lat: number, lon: number, scale = 3.6, upLat = 90, upLon = 0) { titleOverride = { direction: dir(lat, lon), up: dir(upLat, upLon), scale }; },
      ring(lat: number, lon: number, radius: number) {
        const c = dir(lat, lon), t = sphereTangent(c), b = new Vector3().crossVectors(c, t), points: number[] = [];
        for (let i = 0; i <= 48; i++) { const a = i / 48 * Math.PI * 2; const n = c.clone().addScaledVector(t, Math.cos(a) * radius / R2).addScaledVector(b, Math.sin(a) * radius / R2).normalize(); const r = world.sampleRadius(n) + 0.046; points.push(n.x * r, n.y * r, n.z * r); }
        lasso.addRing(points, false);
      },
      look: toonShared,
      ribbonPoint(t: number) { const n = ribbonPoint(t); return n.multiplyScalar(world.sampleRadius(n)).toArray(); },
      talk(id: string) { const npc = npcs.find(n => n.id === id); if (npc) talk(npc); },
      ui, sound, herd, lasso, ribbon, world, player, director, progress, camera, follow, capturePostcard,
    };
  }

  let lastTime = performance.now();
  const towardTarget = new Vector3();
  const spoolTipPosition = new Vector3();
  const rightVector = new Vector3();
  function frame(now: number) {
    if (renderer.getContext().isContextLost()) { lastTime = now; requestAnimationFrame(frame); return; }
    const rawDt = Math.max(0, (now - lastTime) / 1000), dt = Math.min(rawDt, .075); lastTime = now;
    if (document.hidden) { requestAnimationFrame(frame); return; }
    time += dt;
    fxUniforms.uPixelHeight.value = renderer.domElement.height;
    if (started) {
      const carrying = lasso.laying || ribbon.carrying;
      player.group.userData.dialogueOpen = ui.dialogueOpen || !!conversation;
      player.presentation.spoolTurns = lasso.laidDistance + ribbon.length;
      player.presentation.spoolFill = lasso.laying ? lasso.remaining : 1;
      player.presentation.heldThread = lasso.laying ? '#ff8fb1' : ribbon.carrying ? '#ffcf4a' : null;
      player.presentation.gesture = time < cheerUntil ? 'cheer' : 'none';
      player.presentation.lookAt = conversation?.focus ?? null;
      const frozen = ui.blocked || cinematic.active;
      player.update(dt, frozen ? { x: 0, y: 0, sprint: false, jump: false } : ui.input, follow.forward); ui.input.jump = false;
      if (conversation) {
        const heading = conversation.position.clone().sub(player.position).projectOnPlane(player.normal);
        if (heading.lengthSq() > .01) player.forward.copy(turnHeading(player.forward, heading.normalize(), player.normal, 1 - Math.exp(-dt * 4)));
      }
      // bouncy mushrooms
      bounceCooldown = Math.max(0, bounceCooldown - dt);
      if (player.grounded && bounceCooldown <= 0) {
        for (const bouncer of world.bouncers) {
          const offset = player.position.clone().sub(bouncer.top);
          const height = offset.dot(bouncer.normal);
          const across = offset.addScaledVector(bouncer.normal, -height).length();
          if (across < bouncer.radius && height > -0.25 && height < 0.3) {
            const v = player.physics.velocity;
            v.addScaledVector(bouncer.normal, bouncer.power - v.dot(bouncer.normal));
            player.physics.grounded = false;
            bouncer.squash(); sound2.boing(); bounceCooldown = 0.4;
          }
        }
      }
      const spoolTip = player.character.attachments?.spoolTip?.getWorldPosition(spoolTipPosition);
      const closed = lasso.update({ time, dt, playerPosition: player.position, playerNormal: player.normal, grounded: player.grounded, spoolTip });
      if (closed === 'empty') { sound.threadTaut(); ui.showNotice(() => t2('notice.out'), 3); }
      else if (closed) director.closed(closed, time);
      ribbon.update(time, player.position, player.normal, player.grounded, spoolTip);
      const blocks = (a: Vector3, b: Vector3) => lasso.blocks(a, b);
      const bleats = herd.update({ time, dt, player: player.position, sprinting: ui.input.sprint && player.moving > 0.5, blocks });
      if (bleats.length) {
        rightVector.copy(follow.forward).cross(player.normal).normalize();
        for (const bleat of bleats.slice(0, 2)) {
          const distance = bleat.position.distanceTo(player.position);
          const level = Math.max(0, 1 - distance / 9) * (bleat.loud ? 1 : 0.7);
          if (level < 0.05) continue;
          const pan = sphereTangent(player.normal, bleat.position.clone().sub(player.position)).dot(rightVector);
          sound2.bleat(bleat.pitch, pan * 0.8, level);
          herd.get(bleat.id).bleatFlash = time + 0.5;
        }
      }
      if (cinematic.active) {
        cinematic.update(dt, camera);
        if (cinematicHeld && chapterCardShown && !postcardPending && !ui.blocked) {
          cinematic.release(); cinematicHeld = false; chapterCardShown = false; finaleNightTarget = 0;
          follow.reset(player); follow.arrive(2.2); phase = 'arrival';
        }
      } else follow.update(dt, player, world);
      lighting.update(player.renderPosition, player.renderNormal, follow.forward, dt);
      if (phase === 'arrival' && !follow.presenting && !cinematic.active) {
        ui.setTransition(false); phase = 'playing';
        const mira = npcs.find(npc => npc.id === 'mira');
        if (director.introPending && mira) talk(mira);
      }
      director.update(dt);
      for (const npc of npcs) {
        const visible = npc.position.distanceTo(player.position) < 16;
        npc.update(dt, player.position, conversation === npc, ui.dialogueSpeaking, visible);
      }

      // what E would do here
      action = null; activeNpc = undefined;
      if (!ui.blocked && !cinematic.active) {
        const spindle = world.anchors.spindle.position;
        if (ribbon.carrying && player.position.distanceTo(spindle) < 1.9) action = ribbon.allGates ? { kind: 'close' } : { kind: 'wait' };
        else if (director.ribbonReady && !ribbon.carrying && !lasso.busy && player.position.distanceTo(spindle) < 1.9) action = { kind: 'pick' };
        if (!action || action.kind === 'wait') {
          let closest = Infinity;
          for (const npc of npcs) {
            const distance = npc.position.distanceTo(player.position);
            if (distance < npc.talkDistance && distance < closest && canTalkTo(npc)) { closest = distance; activeNpc = npc; }
          }
          if (activeNpc && !action) action = { kind: 'talk', npc: activeNpc };
        }
        if ((!action || action.kind === 'talk') && !carrying && !lasso.busy && !director.finaleRunning) {
          const nearest = herd.nearestWild(player.position);
          const sheepDistance = nearest ? nearest.position.distanceTo(player.position) : Infinity;
          const npcDistance = action?.kind === 'talk' ? action.npc.position.distanceTo(player.position) : Infinity;
          // a sheep right beside you wins over small talk (Mira stands near the tutorial sheep)
          if (nearest && sheepDistance < 7 && (!action || (sheepDistance < 3.2 && sheepDistance < npcDistance))) action = { kind: 'lasso', name: t2(`sheep.${nearest.id}` as Text2Key) };
        }
      }
      let prompt: { subject: string; action: string } | null = null;
      if (action?.kind === 'talk') prompt = { subject: t2(`name.${action.npc.id}` as Text2Key), action: t2('prompt.talk') };
      else if (action?.kind === 'lasso') prompt = { subject: action.name, action: t2('prompt.lasso') };
      else if (action?.kind === 'pick') prompt = { subject: t2('spindle'), action: t2('prompt.pick') };
      else if (action?.kind === 'close') prompt = { subject: t2('spindle'), action: t2('prompt.close') };
      else if (action?.kind === 'wait') prompt = { subject: t2('spindle'), action: `${t2('prompt.wait')} ${4 - ribbon.gatesPassed}` };
      ui.setPrompt(ui.blocked || cinematic.active ? null : prompt);
      ui.setSpool(lasso.laying ? { color: '#ff8fb1', remaining: lasso.remaining, taut: lasso.remaining < 0.04 } : ribbon.carrying ? { color: '#ffcf4a', remaining: 1, taut: false } : null);

      const objective = director.objective(player.position);
      if (objective.title !== lastObjective) { lastObjective = objective.title; refreshObjective(); }
      if (objective.target) {
        towardTarget.copy(objective.target).sub(player.position).projectOnPlane(player.normal).normalize();
        const right = follow.forward.clone().cross(player.normal).normalize();
        const bearing = Math.atan2(towardTarget.dot(right), towardTarget.dot(follow.forward));
        const distance = Math.acos(Math.min(1, Math.max(-1, player.normal.dot(objective.target.clone().normalize())))) * R2;
        ui.setDestination(objective.targetName, distance, bearing);
      } else ui.setDestination(null);

      if (ui.dialogueOpen && ui.dialogueSpeaking && dialogueVoice) sound.dialogue(dialogueVoice);
      else sound.stopDialogue();
      sound.update({ dt, moving: player.moving, grounded: player.grounded, sprinting: ui.input.sprint,
        verticalSpeed: player.physics.velocity.dot(player.normal), water: false, active: phase === 'playing' && !ui.blocked, life: director.life });
      saveElapsed += dt; if (saveElapsed >= 5) { saveElapsed = 0; savePose(); }
      const ratio = quality.update(rawDt);
      if (ratio !== undefined) { renderer.setPixelRatio(ratio); resize(); }
      // effects follow the courier
      fxUniforms.uPlayer.value.copy(player.renderPosition);
      fxUniforms.uPlayerUp.value.copy(player.renderNormal);
      (dust.material as ShaderMaterial).uniforms.uGround.value = player.renderPosition.length();
      (fireflies.material as ShaderMaterial).uniforms.uGround.value = player.renderPosition.length();
    } else {
      titleCamera();
      herd.update({ time, dt, player: new Vector3(0, -100, 0), sprinting: false, blocks: () => false });
      for (const npc of npcs) npc.update(dt, new Vector3(0, -100, 0), false, false, true);
    }
    dust.visible = fireflies.visible = started;
    burst.update();
    revival.update(dt, time);
    sky.update(time, started ? player.renderNormal : undefined, player.renderForward);
    world.update(time, dt); ui.update(time);
    look.title += ((started ? 0 : 1) - look.title) * (1 - Math.exp(-dt * 1.3));
    if (look.title < 0.0005) look.title = 0;
    look.finaleNight += (finaleNightTarget - look.finaleNight) * (1 - Math.exp(-dt * .5));
    applyLook();
    if (director.finaleRunning || director.finished) world.setBalloonLift(0);
    shadows.refresh();
    inkRenderer.render(dt);
    if (captureRequest) { const deliver = captureRequest; captureRequest = null; deliver(snapshotCanvas(renderer.domElement)); }
    frames++; frameSeconds += rawDt;
    if (frameSeconds > 1) { fps = Math.round(frames / frameSeconds); frames = 0; frameSeconds = 0; }
    if (import.meta.env.DEV && now - lastEvidence > 150) {
      worldHost.dataset.gameState = JSON.stringify({
        ready: true, chapter: 2, started, phase, home: herd.homeCount, wild: herd.wildCount, lasso: lasso.laying, remaining: lasso.remaining, rings: lasso.ringCount,
        ribbon: ribbon.carrying, gates: ribbon.gatesPassed, action: action?.kind ?? null, dialogueOpen: ui.dialogueOpen, blocked: ui.blocked,
        objective: director.objective(player.position).title, position: player.position.toArray(), normal: player.normal.toArray(), forward: follow.forward.toArray(),
        grounded: player.grounded, moving: player.moving, fps, finished: director.finished,
        sheep: herd.sheep.map(s => ({ id: s.id, state: s.state, mode: s.mode, position: s.position.toArray().map(v => +v.toFixed(2)) })),
        renderStats: inkRenderer.stats(), shadows: shadows.stats(), world: world.stats(), pixelRatio: renderer.getPixelRatio(),
        cameraPosition: camera.position.toArray(),
      }); lastEvidence = now;
    }
    requestAnimationFrame(frame);
  }
  let lastObjective = '';
  requestAnimationFrame(frame);
  void FOLD;
}

boot().catch(error => {
  console.error(error);
  ui.showError(() => t2('loadError'), () => location.reload());
});
