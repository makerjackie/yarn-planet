import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import {
  crossesPath, findClosure, loopPoints, loopPolygon, pointInPolygon, polygonArea, project, tangentPlane,
} from '../src/chapter2/loop.ts';
import { parseChapter2Save } from '../src/chapter2/progress.ts';
import { TEXT2 } from '../src/chapter2/text.ts';
import {
  BUSHES, FOLD, GATE_ANGLES, MESA, MUSHROOMS, R2, SHEEP, SPINDLE, STONE_RING, arc, dir, ribbonDistance, ribbonPoint,
} from '../src/chapter2/data.ts';
import { terrainRadius } from '../src/chapter2/terrain.ts';

/** A walked path on the planet, projected like the lasso does. */
function planarPath(points: Vector3[]) {
  const plane = tangentPlane(points[0].clone().normalize());
  const planar: number[] = [];
  for (const p of points) planar.push(...project(plane, p.x, p.y, p.z));
  return { plane, planar };
}
const onPlanet = (x: number, z: number) => new Vector3(x, R2, z).normalize().multiplyScalar(R2);

test('projected coordinates are in surface units near the stake', () => {
  const plane = tangentPlane(new Vector3(0, 1, 0));
  const a = project(plane, 0, R2, 0), b = project(plane, 1, R2, 0);
  assert.ok(Math.abs(Math.hypot(b[0] - a[0], b[1] - a[1]) - 1) < 1e-6);
});

test('a path crossing itself closes a loop that contains the circled point', () => {
  const points: Vector3[] = [];
  for (let i = 0; i <= 7; i++) points.push(onPlanet(i * 0.22, 0.3));
  for (let i = 1; i <= 60; i++) { const a = i / 40 * Math.PI * 2; points.push(onPlanet(Math.cos(a) * 1.54, Math.sin(a) * 1.54)); }
  const { plane, planar } = planarPath(points);
  let closure = null, count = 0, length = 0;
  for (let c = 2; c <= points.length; c++) {
    length += points[c - 1].distanceTo(points[c - 2]);
    closure = findClosure(planar, c, length);
    if (closure) { count = c; break; }
  }
  assert.ok(closure && closure.kind === 'cross', 'the circle crosses the outbound spoke');
  const polygon = loopPolygon(planar, count, closure);
  assert.ok(polygonArea(polygon) > 4, 'loop area is about a 1.5 radius circle');
  const centre = project(plane, ...onPlanet(0.2, 0.1).toArray() as [number, number, number]);
  assert.ok(pointInPolygon(centre[0], centre[1], polygon));
  const outside = project(plane, ...onPlanet(3, 0).toArray() as [number, number, number]);
  assert.ok(!pointInPolygon(outside[0], outside[1], polygon));
  const world = loopPoints(points.flatMap(p => p.toArray()), count, closure);
  assert.deepEqual(world.slice(0, 3), world.slice(-3), 'the ring is closed');
});

test('a straight walk never closes, and neighbours do not count as crossings', () => {
  const points = Array.from({ length: 40 }, (_, i) => onPlanet(i * 0.22, Math.sin(i * 0.4) * 0.3));
  const { planar } = planarPath(points);
  for (let c = 2; c <= points.length; c++) assert.equal(findClosure(planar, c, c * 0.22), null);
});

test('sheep cannot step across laid yarn', () => {
  const planar = [0, 0, 2, 0, 2, 2];
  assert.ok(crossesPath(planar, 3, 1, -1, 1, 1));
  assert.ok(!crossesPath(planar, 3, -1, -1, -1, 1));
});

test('chapter two saves are validated', () => {
  assert.equal(parseChapter2Save('nope'), null);
  assert.equal(parseChapter2Save(JSON.stringify({ version: 2 })), null);
  const save = parseChapter2Save(JSON.stringify({ version: 1, home: ['marshmallow', 'wolf', 'marshmallow'], rings: [[1, 2, 3], [1, 2]], flags: ['seen:mira.intro', 4], ribbon: null, pose: { position: [0, 10, 0], forward: [1, 0, 0] } }));
  assert.deepEqual(save?.home, ['marshmallow']);
  assert.equal(save?.rings.length, 1);
  assert.deepEqual(save?.flags, ['seen:mira.intro']);
});

test('every language has every chapter-two line with the same placeholders', () => {
  const zh = TEXT2.zh;
  for (const [language, table] of Object.entries(TEXT2)) {
    for (const key of Object.keys(zh) as (keyof typeof zh)[]) {
      assert.ok(table[key], `${language} is missing ${key}`);
      const want = (zh[key].match(/\{\w+\}/g) ?? []).sort().join();
      assert.equal((table[key].match(/\{\w+\}/g) ?? []).sort().join(), want, `${language} ${key} placeholders`);
      assert.equal(table[key].split('|').length, zh[key].split('|').length, `${language} ${key} line count`);
    }
  }
});

test('the finale ribbon route stays clear of the big landmarks', () => {
  const clear: [Vector3, number][] = [[dir(FOLD.lat, FOLD.lon), FOLD.radius + 1], [dir(MESA.lat, MESA.lon), MESA.wall + 1], [dir(STONE_RING.lat, STONE_RING.lon), STONE_RING.radius + 1], ...BUSHES.map(b => [dir(b.lat, b.lon), 1.6] as [Vector3, number])];
  for (const [centre, radius] of clear) assert.ok(ribbonDistance(centre) > radius);
  for (const m of MUSHROOMS) assert.ok(ribbonDistance(dir(m.lat, m.lon)) > 1.5);
  assert.ok(arc(ribbonPoint(0), dir(SPINDLE.lat, SPINDLE.lon)) < 1e-6);
  // no cliffs along the route: the ground rises gently everywhere
  for (let i = 0; i < 720; i++) {
    const a = ribbonPoint(i / 720 * Math.PI * 2), b = ribbonPoint((i + 1) / 720 * Math.PI * 2);
    assert.ok(Math.abs(terrainRadius(a) - terrainRadius(b)) < 0.1, `steep step on the ribbon route at ${i}`);
  }
  assert.equal(GATE_ANGLES.length, 4);
});

test('the mesa is only reachable from above and its sheep sleeps on top', () => {
  const pudding = SHEEP.find(s => s.id === 'pudding')!;
  const top = terrainRadius(dir(pudding.lat, pudding.lon));
  const foot = terrainRadius(dir(MUSHROOMS[0].lat, MUSHROOMS[0].lon));
  assert.ok(top - foot > 1.6, 'the mesa top is well above its foot');
  assert.ok(arc(dir(MUSHROOMS[0].lat, MUSHROOMS[0].lon), dir(MESA.lat, MESA.lon)) > MESA.wall + 0.3);
});
