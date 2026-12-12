// The Depot as geometry: rooms, doorways, the things on the walls, and the
// questions both the simulation and the renderer ask about them (can I
// stand here, can I see that, how do I walk there). No three.js in this file;
// the room runs it without a renderer.
//
// Metres. x runs east, z runs south, so the plan below reads like a map.
// The building:
//
//   z 0   +-----------Stage-----------+------Backstage------+
//         |                           |               (gen) |
//   z 11  +------+---------+----------+----------+----------+
//         |      |                    |                     |
//         |Arcade|      Main Hall     |       Kitchen       |
//         |      |                    |                     |
//   z 25  +-+--+-+---+----------------+--+-------+--+----+--+
//           |W |     |     Snack Bar     |          |E   |
//           |e |     +--+----------------+          |a   |
//           |s |        |   Ducts   |               |s   |
//           |t +--------+---+---V---+---+-----------+t   |
//           |  Hall     L     Booth     R       Hall     |
//   z 44    +-----------+---------------+----------------+
//
// The answers depend only on the building, so the caches below (the obstacle buckets, the waypoint graph and the
// last rect walkable() found a point in) are kept here rather than by the caller. None of them changes an answer.

import { defined } from './check.ts';
import { DRESSING, obstacles } from './dressing.ts';
import type { DoorKey, Doors, PerMascot, Point, Rect } from './types.ts';

export const PLAYER_R = 0.35,
  MASCOT_R = 0.7;
export const EYE = 1.65,
  DOOR_H = 3;
// The length of (x, z) by the plain formula. Math.hypot rounds differently in the last bits, and the seeded snapshots
// were taken with this one.
export const hypot = (x: number, z: number): number => Math.sqrt(x * x + z * z);
export const dist = (a: Point, b: Point): number => hypot(a.x - b.x, a.z - b.z);
// The turn from yaw b to yaw a by the short way round, between -pi and pi.
export const angDiff = (a: number, b: number): number => {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};
// The building's footprint in metres, from the origin. Every room and doorway lies inside it (map.test.ts), and
// the floor-plan grids, the lightmap and the wall map cover exactly this.
export const SIZE_X = 42,
  SIZE_Z = 44;
// The middle of a rect.
export const rectMid = ([x0, z0, x1, z1]: Rect): Point => ({ x: (x0 + x1) / 2, z: (z0 + z1) / 2 });

// rects: [x0, z0, x1, z1]. A room with two overlaps them so you can walk from one into the other.
// h: ceiling height.
export interface Room {
  name: string;
  h: number;
  rects: [Rect, ...Rect[]]; // every room has at least one
}
// A doorway is the hole through the half-metre wall between two rooms.
// axis: the direction you walk through it. key: one of the booth's three
// doors, which can be shut. h: lintel height.
export interface Doorway {
  a: number;
  b: number;
  rect: Rect;
  axis: 'x' | 'z';
  h?: number;
  key?: DoorKey;
}
// A thing with a place. face: the way the thing looks out from its wall, as a yaw (0 faces south, +z).
export interface Fixture {
  room: number;
  x: number;
  z: number;
  face: number;
}
// A place to hide. x, z: the locker itself. at: where a guard stands to step in, in front of its doors.
export interface Hide extends Fixture {
  at: Point;
}
// A point and the way something there faces.
export interface Pose extends Point {
  yaw: number;
}
// A stretch of wall, as seen from inside its room. (nx, nz) points into the room; y0 is where it starts above the floor.
export interface Wall {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  nx: number;
  nz: number;
  y0: number;
  h: number;
  room: number;
}
// A piece of floor and ceiling. A doorway's has room -1 and the doorway in door.
export interface Slab {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  h: number;
  room: number;
  door?: Doorway;
}
// A waypoint. door: the doorway it stands beside, for the two either side of one.
export interface NavNode extends Point {
  room: number;
  door?: Doorway;
}
// A way from one waypoint to another: to, its index, and d, how far. key: the booth door it goes through. duct: it
// is inside the ducts, where only Squish goes.
export interface NavLink {
  to: number;
  d: number;
  key?: DoorKey | undefined; // buildNav copies the doorway's key, so a link through an unkeyed doorway has key: undefined
  duct?: boolean;
}
export interface Nav {
  nodes: NavNode[];
  links: NavLink[][];
}
// What route() is asked. doors: shut doors block the way. ducts: may it use the ducts. r: the walker's radius.
export interface RouteOptions {
  doors?: Doors | undefined;
  ducts?: boolean | undefined;
  r?: number | undefined;
  direct?: boolean | undefined; // take the shortest way as if every door were open, and stop at the first shut one on it
}
// What route() answers. blocked: the key of the shut door the route stops in front of.
export interface Route {
  path: Point[];
  blocked?: DoorKey | undefined; // route() sets it from a lookup that can miss, so it can be present and undefined
}

// Room indices: 0 to 8 are the rooms outside, 9 is the booth.
export const BOOTH = 9,
  DUCTS = 8;
export const ROOMS3: [Room, ...Room[]] = [
  { name: 'Storage Stage', h: 5.2, rects: [[10, 0, 27, 11]] },
  { name: 'Backstage', h: 3.8, rects: [[27.5, 0, 42, 11]] },
  { name: 'Arcade', h: 3.8, rects: [[0, 11.5, 11.5, 25]] },
  { name: 'Main Hall', h: 4.4, rects: [[12, 11.5, 27, 25]] },
  { name: 'Kitchen', h: 3.6, rects: [[27.5, 11.5, 42, 25]] },
  {
    name: 'West Hall',
    h: 3.2,
    rects: [
      [2, 25.5, 6, 42.5],
      [2, 38.5, 14.5, 42.5],
    ],
  },
  { name: 'Snack Bar', h: 3.6, rects: [[13, 25.5, 31, 33]] },
  {
    name: 'East Hall',
    h: 3.2,
    rects: [
      [36, 25.5, 40, 42.5],
      [27.5, 38.5, 40, 42.5],
    ],
  },
  { name: 'Ducts', h: 2.3, rects: [[14, 33.5, 26, 36]] },
  { name: 'Security Booth', h: 3.1, rects: [[15, 36.5, 27, 44]] },
];

export const DOORWAYS: Doorway[] = [
  { a: 0, b: 1, rect: [27, 4, 27.5, 6.6], axis: 'x' },
  { a: 0, b: 3, rect: [18, 11, 20.6, 11.5], axis: 'z' },
  { a: 1, b: 4, rect: [34, 11, 36.6, 11.5], axis: 'z' },
  { a: 2, b: 3, rect: [11.5, 17, 12, 19.6], axis: 'x' },
  { a: 3, b: 4, rect: [27, 17, 27.5, 19.6], axis: 'x' },
  { a: 2, b: 5, rect: [2.7, 25, 5.3, 25.5], axis: 'z' },
  { a: 3, b: 6, rect: [18, 25, 20.6, 25.5], axis: 'z' },
  { a: 4, b: 6, rect: [28, 25, 30.6, 25.5], axis: 'z' },
  { a: 4, b: 7, rect: [36.7, 25, 39.3, 25.5], axis: 'z' },
  { a: 6, b: 8, rect: [15, 33, 16.8, 33.5], axis: 'z', h: 2 },
  { a: 8, b: 9, rect: [22, 36, 23.8, 36.5], axis: 'z', h: 2, key: 'V' },
  { a: 5, b: 9, rect: [14.5, 39.2, 15, 41.8], axis: 'x', key: 'L' },
  { a: 9, b: 7, rect: [27, 39.2, 27.5, 41.8], axis: 'x', key: 'R' },
];

/* ---------- things with a place ---------- */

// Breaker boxes, where faults break out (sim.ts breakOut): one in each room outside the booth and the ducts, and
// a second in four of the big rooms.
export const BOXES: Fixture[] = [
  { room: 0, x: 14.5, z: 10.95, face: Math.PI }, // by the door, not in the corner beside where two of them stand
  { room: 1, x: 41.95, z: 8.5, face: -Math.PI / 2 },
  { room: 2, x: 0.05, z: 14, face: Math.PI / 2 },
  { room: 3, x: 23, z: 11.55, face: 0 },
  { room: 4, x: 41.95, z: 21, face: -Math.PI / 2 },
  { room: 5, x: 2.05, z: 33, face: Math.PI / 2 },
  { room: 6, x: 30.95, z: 31, face: -Math.PI / 2 },
  { room: 7, x: 39.95, z: 32, face: -Math.PI / 2 },
  { room: 0, x: 10.05, z: 5, face: Math.PI / 2 },
  { room: 2, x: 8, z: 24.95, face: Math.PI },
  { room: 3, x: 23.5, z: 24.95, face: Math.PI },
  { room: 4, x: 31.7, z: 24.95, face: Math.PI },
];
// The generator is the point a guard cranks it from; the machine stands behind that, in the booth's south-west corner beside the charger.
export const GENERATOR: Fixture = { room: 9, x: 16, z: 42.4, face: Math.PI };
export const CHARGER: Fixture = { room: 9, x: 21, z: 43.95, face: Math.PI };
// The gift shop's carton of Mini Biggses (TOY.box in sim.ts), on the floor in the corner by the coat rack.
export const TOY_BOX: Fixture = { room: 9, x: 25.6, z: 43.45, face: Math.PI };
export const WALL_MAP: Fixture = { room: 9, x: 18.5, z: 36.55, face: 0 };
// The front edge of the booth's desk, under its monitors. A guard stands here to watch the cameras.
export const DESK: Fixture = { room: 9, x: 20.35, z: 37.7, face: 0 };
// The two sheets a guard can read on that desk: the page on its open logbook, and the fax on the pile at its left end.
export const PAPER_AT = { log: { x: 20.86, z: 37.42 }, fax: { x: 19.6, z: 37.42 } } as const satisfies Record<string, Point>;
// A security camera, high in a corner of its room and aimed at look. name: the label on its feed. pan: a camera in an
// L-shaped hall cannot take in both arms at once, so it turns up to this many radians either way of look to follow a
// mascot (cams.ts), and sweeps between the arms while there is none.
export interface Cam extends Point {
  room: number;
  name: string;
  y: number;
  look: Point;
  pan?: number;
}
// Numbered for the keys that pick them, in rows as on the plan. Each room's camera is in a corner and looks along the
// line halfway between its two walls, so its picture (CAM_HALF either way) takes in the whole room. Each hall's is at
// the elbow and pans. The ducts have none: a motion sensor (cams.ts) stands in for one there.
export const CAMS: Cam[] = [
  { room: 0, name: 'Stage', x: 26.6, z: 0.4, y: 3.2, look: { x: 23, z: 4 } }, // on the stage, under the valance
  { room: 1, name: 'Backstage', x: 41.6, z: 10.6, y: 3.45, look: { x: 37.6, z: 6.6 } },
  { room: 2, name: 'Arcade', x: 11.1, z: 11.9, y: 3.45, look: { x: 7.1, z: 15.9 } },
  { room: 3, name: 'Main Hall', x: 26.6, z: 11.9, y: 4, look: { x: 21.7, z: 16.8 } },
  { room: 4, name: 'Kitchen', x: 41.6, z: 11.9, y: 3.25, look: { x: 37.9, z: 15.6 } },
  { room: 5, name: 'West Hall', x: 2.4, z: 42.1, y: 2.85, look: { x: 5.4, z: 39.1 }, pan: 0.65 },
  { room: 6, name: 'Snack Bar', x: 30.6, z: 25.9, y: 3.25, look: { x: 26.9, z: 29.6 } },
  { room: 7, name: 'East Hall', x: 39.6, z: 42.1, y: 2.85, look: { x: 36.6, z: 39.1 }, pan: 0.65 },
];
// What a camera's picture takes in: half its width as an angle off where it looks (a little over the 45 degrees a
// corner needs), and how far into the dark it shows.
export const CAM_HALF = 0.82,
  CAM_RANGE = 22;
// The camera an arrow key moves to from camera i: the nearest whose room lies that way (dx, dz on the plan, z down
// the screen) on the plan, within 60 degrees of it, a step to the side counting double. i when there is none.
export function camToward(i: number, dx: number, dz: number): number {
  const at = CAMS[i];
  if (!at) return i;
  const from = roomCentre(at.room);
  let best = i,
    cost = Infinity;
  for (const [j, c] of CAMS.entries()) {
    const to = roomCentre(c.room),
      ax = to.x - from.x,
      az = to.z - from.z,
      along = ax * dx + az * dz,
      side = Math.abs(ax * dz - az * dx);
    if (j === i || along <= 0 || side > along * Math.sqrt(3)) continue;
    if (along + 2 * side < cost) {
      cost = along + 2 * side;
      best = j;
    }
  }
  return best;
}
// The button for each booth door, on the wall inside the booth beside it.
export const PANELS: Record<DoorKey, Point & { face: number }> = {
  L: { x: 15.05, z: 38.6, face: Math.PI / 2 },
  R: { x: 26.95, z: 38.6, face: -Math.PI / 2 },
  V: { x: 24.5, z: 36.55, face: 0 },
};
// Where a spare battery can turn up.
export const BATTERY_SPOTS: Point[] = [
  { x: 12, z: 9.5 },
  { x: 25, z: 1.5 },
  { x: 30, z: 9 },
  { x: 1.5, z: 23.5 },
  { x: 9.5, z: 13 },
  { x: 14, z: 13.5 },
  { x: 25.5, z: 23 },
  { x: 40.5, z: 13 },
  { x: 29.5, z: 23.5 },
  { x: 4, z: 30 },
  { x: 28, z: 27 },
  { x: 14.5, z: 31.5 },
  { x: 38, z: 36 },
  { x: 25, z: 34.8 },
  { x: 9, z: 41.5 },
  { x: 33, z: 41.5 },
];
// Where a page of the log can turn up, on the floor in a corner or against a wall, two or so a room. A few pages have
// a place of their own instead (log.ts).
export const PAGE_SPOTS: Point[] = [
  { x: 25, z: 9 },
  { x: 33, z: 0.7 },
  { x: 41.3, z: 3 },
  { x: 0.7, z: 12.2 },
  { x: 10.8, z: 17 },
  { x: 12.7, z: 24.3 },
  { x: 24.6, z: 12.2 },
  { x: 41.3, z: 24.3 },
  { x: 28.2, z: 12.2 },
  { x: 3, z: 41.8 },
  { x: 13.8, z: 41.8 },
  { x: 30.3, z: 32.3 },
  { x: 13.7, z: 26.2 },
  { x: 39.3, z: 26.2 },
  { x: 28.2, z: 41.8 },
  { x: 14.6, z: 34.7 },
];
// The corkboard the pages are pinned to, on the booth's back wall beside the generator, behind whoever sits at the
// desk.
export const BOARD: Fixture = { room: 9, x: 17.9, z: 43.95, face: Math.PI };
// Places to hide: every locker in DRESSING outside the booth (the booth's hold coats). A guard steps in from `at`,
// in front of its doors, and is somewhere no mascot looks unless it saw them go in or stands outside long enough
// (sim.ts openLockers). x, z: the locker itself. face: the way its doors look out.
export const HIDES: Hide[] = DRESSING.flatMap((rows, room) =>
  room === BOOTH
    ? []
    : rows
        .filter(r => r[0] === 'locker')
        .map(([, x, z, yaw]) => {
          const face = (yaw * Math.PI) / 180;
          return { room, x, z, face, at: { x: x + Math.sin(face) * 0.85, z: z + Math.cos(face) * 0.85 } };
        })
);
// Where each mascot stands when it is not walking, by MASC index, and which way it faces.
export const REST: PerMascot<Pose> = [
  { x: 16, z: 3, yaw: 0 },
  { x: 21, z: 3, yaw: 0 },
  { x: 16, z: 28, yaw: Math.PI / 2 },
  { x: 33, z: 3.5, yaw: 0 },
];
export const spawnPoint = (i: number): Pose => ({ x: 18.5 + (i % 4) * 1.6, z: 41.5 - Math.floor(i / 4) * 1.4, yaw: Math.PI });

// Solid things standing on the floor: [x0, z0, x1, z1]. Players and mascots
// walk round them. They come from the furniture table in dressing.ts,
// which is plain data, so the simulation knows them without loading a model.
export const OBSTACLES: readonly Rect[] = obstacles(GENERATOR);

/* ---------- standing and seeing ---------- */

// A booth door that is shut, or the doorway Greg is wedged in (Doors.jam).
const shutDoor = (d: Doorway, doors?: Doors | null) => (d.key && doors?.[d.key]) || (doors?.jam !== undefined && DOORWAYS[doors.jam] === d);

// The obstacles sorted into two-metre squares of floor, so walkable() only asks about the few near its point.
// Each is filed under every square within a metre of it, which covers any radius walkable() is asked about.
const CELL = 2,
  COLS = 24;
let buckets: Rect[][] | null = null;
function bucketObstacles(): Rect[][] {
  const out: Rect[][] = [];
  for (const o of OBSTACLES)
    for (let cz = ((o[1] - 1) / CELL) | 0; cz <= (((o[3] + 1) / CELL) | 0); cz++)
      for (let cx = ((o[0] - 1) / CELL) | 0; cx <= (((o[2] + 1) / CELL) | 0); cx++) {
        const at = cz * COLS + cx,
          bucket = out[at];
        if (bucket) bucket.push(o);
        else out[at] = [o];
      }
  return out;
}

// The first rect, in room order, that a circle of radius r centred here fits inside.
function rectAround(x: number, z: number, r: number): Rect | undefined {
  for (const room of ROOMS3) for (const rect of room.rects) if (x >= rect[0] + r && x <= rect[2] - r && z >= rect[1] + r && z <= rect[3] - r) return rect;
  return undefined;
}

let lastRect = ROOMS3[0].rects[0];
// Can a circle of radius r be centred here? doors: S.doors, or nothing to ignore shut doors.
// over: ignore the furniture, for questions about reaching across it.
export function walkable(x: number, z: number, r: number, doors?: Doors | null, over?: boolean): boolean {
  // Most questions are about a point next to the last one asked about, so try the rect that one was in first.
  let inside = x >= lastRect[0] + r && x <= lastRect[2] - r && z >= lastRect[1] + r && z <= lastRect[3] - r;
  if (!inside) {
    const rect = rectAround(x, z, r);
    if (rect) {
      inside = true;
      lastRect = rect;
    }
  }
  if (!inside)
    for (const d of DOORWAYS) {
      if (shutDoor(d, doors)) continue;
      const [x0, z0, x1, z1] = d.rect,
        along = r + 0.06;
      if (
        d.axis === 'x' ? x >= x0 - along && x <= x1 + along && z >= z0 + r && z <= z1 - r : z >= z0 - along && z <= z1 + along && x >= x0 + r && x <= x1 - r
      ) {
        inside = true;
        break;
      }
    }
  if (!inside) return false;
  if (over) return true;
  buckets ||= bucketObstacles();
  const near = buckets[((z / CELL) | 0) * COLS + ((x / CELL) | 0)];
  if (near) for (const o of near) if (x > o[0] - r && x < o[2] + r && z > o[1] - r && z < o[3] + r) return false;
  return true;
}

// Move a circle by (dx, dz), sliding along whatever it meets. Changes p.x and
// p.z and returns how far it got as a fraction of what was asked.
export function slide(p: Point, dx: number, dz: number, r: number, doors?: Doors | null): number {
  const len = hypot(dx, dz);
  if (!len) return 1;
  const steps = Math.ceil(len / (r * 0.5)),
    sx = dx / steps,
    sz = dz / steps,
    x0 = p.x,
    z0 = p.z;
  for (let i = 0; i < steps; i++) {
    if (walkable(p.x + sx, p.z + sz, r, doors)) {
      p.x += sx;
      p.z += sz;
    } else if (sx && walkable(p.x + sx, p.z, r, doors)) p.x += sx;
    else if (sz && walkable(p.x, p.z + sz, r, doors)) p.z += sz;
    else break;
  }
  return hypot(p.x - x0, p.z - z0) / len;
}

// Is the straight line between two points clear for something of radius r?
// With r near 0 this is line of sight: walls and shut doors block it.
// It looks every 0.35 m along a body's line, where every wall is 0.5 m plus the body either side. A thin line looks
// every THIN: at 0.35 one crossing the end of a wall or a doorway's jamb could step over 30 cm of it, and a mascot
// reached a guard through the wall between the ducts and the booth.
const THIN = 0.08;
export function clear(ax: number, az: number, bx: number, bz: number, r: number, doors?: Doors | null, over?: boolean): boolean {
  const len = hypot(bx - ax, bz - az),
    steps = Math.max(1, Math.ceil(len / (r < 0.1 ? THIN : 0.35)));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (!walkable(ax + (bx - ax) * t, az + (bz - az) * t, r, doors, over)) return false;
  }
  return true;
}
export const sees = (ax: number, az: number, bx: number, bz: number, doors?: Doors | null): boolean => clear(ax, az, bx, bz, 0.04, doors);
// Could an arm get from here to there? Walls and shut doors stop it. Furniture does not.
export const reaches = (ax: number, az: number, bx: number, bz: number, doors?: Doors | null): boolean => clear(ax, az, bx, bz, 0.04, doors, true);
// Can any of a body of radius r standing at b be seen from a? Lines to its middle and out to its edges across the
// view, GLIMPSE apart, so a slice of it showing past a door jamb still counts. An edge point inside a wall is pulled
// back toward the middle until it is out: the part in the wall is hidden anyway, but the part just short of it may not be.
// Walls and shut doors block it, furniture does not: a table hides none of a body from the eye.
const GLIMPSE = 0.25; // metres: closer gave no fewer misses in testing
export function glimpses(ax: number, az: number, bx: number, bz: number, r: number, doors?: Doors | null): boolean {
  if (reaches(ax, az, bx, bz, doors)) return true;
  const d = hypot(bx - ax, bz - az) || 1,
    ux = -(bz - az) / d,
    uz = (bx - ax) / d,
    n = Math.ceil(r / GLIMPSE);
  for (const side of [1, -1])
    for (let k = 1; k <= n; k++) {
      let o = Math.min(k * GLIMPSE, r) * side;
      const lo = (k - 1) * GLIMPSE;
      while (Math.abs(o) > lo && !walkable(bx + ux * o, bz + uz * o, 0.04, doors, true)) o -= 0.1 * side;
      if (Math.abs(o) <= lo) break; // the wall starts before this point: nothing further out on this side shows
      if (clear(ax, az, bx + ux * o, bz + uz * o, 0.04, doors, true)) return true;
    }
  return false;
}
// Is any of a body of radius r standing at p in camera c's picture? Within its width (and as far as it pans) and
// range, and glimpsed past the walls and shut doors. The game draws the real picture; this is the same question for the balance harness.
export function camSees(c: Cam, p: Point, r: number, doors?: Doors | null): boolean {
  const d = dist(c, p);
  if (d > CAM_RANGE) return false;
  const off = Math.abs(angDiff(Math.atan2(p.x - c.x, p.z - c.z), Math.atan2(c.look.x - c.x, c.look.z - c.z)));
  return off - Math.atan2(r, d) < CAM_HALF + (c.pan ?? 0) && glimpses(c.x, c.z, p.x, p.z, r, doors);
}

// Where a body of radius r gets nearest to (x, z) with nothing but furniture between: the place a mascot walks to
// for a guard tucked in where it does not fit, and reaches in from. Looked for on a grid NEAR_STEP apart, out to
// NEAR_MAX metres. ducts: false leaves out the ducts, for a walker that may not go in. Undefined when there is nowhere
// that near: a wall or a shut door is all the way round.
const NEAR_STEP = 0.15,
  NEAR_MAX = 3;
let ring: [number, number][] | null = null;
let lastNear: { x: number; z: number; r: number; doors: string; ducts: boolean; at: Point | undefined } | null = null;
export function standNear(x: number, z: number, r: number, doors?: Doors | null, ducts = true): Point | undefined {
  const shut = doors ? `${+doors.L}${+doors.V}${+doors.R}${doors.jam ?? ''}` : '';
  // Every mascot after the same guard asks the same thing, and asks again each time it thinks.
  if (lastNear && lastNear.x === x && lastNear.z === z && lastNear.r === r && lastNear.doors === shut && lastNear.ducts === ducts) return lastNear.at;
  if (!ring) {
    ring = [];
    const n = Math.round(NEAR_MAX / NEAR_STEP);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) if (hypot(i, j) <= n) ring.push([i * NEAR_STEP, j * NEAR_STEP]);
    ring.sort((a, b) => hypot(a[0], a[1]) - hypot(b[0], b[1]));
  }
  let at: Point | undefined;
  for (const [dx, dz] of ring) {
    const px = x + dx,
      pz = z + dz;
    if (!walkable(px, pz, r, doors) || (!ducts && roomAt(px, pz) === DUCTS) || !reaches(px, pz, x, z, doors)) continue;
    at = { x: px, z: pz };
    break;
  }
  lastNear = { x, z, r, doors: shut, ducts, at };
  return at;
}

// Which room a point is in, or -1. A doorway counts as the room on its `a` side.
export function roomAt(x: number, z: number): number {
  const i = ROOMS3.findIndex(room => room.rects.some(r => x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3]));
  if (i >= 0) return i;
  for (const d of DOORWAYS) {
    const [x0, z0, x1, z1] = d.rect;
    if (x >= x0 - 0.5 && x <= x1 + 0.5 && z >= z0 - 0.5 && z <= z1 + 0.5) return d.a;
  }
  return -1;
}
export const roomCentre = (i: number): Point => rectMid(defined(ROOMS3[i], `room ${i}`).rects[0]);
// The doorway that booth door k shuts.
export const doorwayOf = (k: DoorKey): Doorway =>
  defined(
    DOORWAYS.find(d => d.key === k),
    `the doorway of door ${k}`
  );

/* ---------- walls, for the renderer ---------- */

// Cut the pieces [a, b] out of the interval [lo, hi].
function cut(lo: number, hi: number, holes: [number, number][]): [number, number][] {
  let out: [number, number][] = [[lo, hi]];
  for (const [a, b] of holes)
    out = out.flatMap(([l, h]): [number, number][] =>
      b <= l || a >= h
        ? [[l, h]]
        : (
            [
              [l, Math.min(h, a)],
              [Math.max(l, b), h],
            ] as [number, number][]
          ).filter(([p, q]) => q - p > 0.01)
    );
  return out;
}

// The doorways of room ri in one edge of one of its rects, each with the stretch of the edge it opens. horiz: the edge
// runs along x. side: its fixed coordinate. lo, hi: its ends. A doorway in the edge's line but outside [lo, hi] belongs
// to another rect and is left out.
export function edgeDoors(
  doorways: readonly Doorway[],
  ri: number,
  horiz: boolean,
  side: number,
  lo: number,
  hi: number
): { d: Doorway; span: [number, number] }[] {
  return doorways
    .filter(
      d =>
        (d.a === ri || d.b === ri) &&
        (horiz ? d.axis === 'z' && (d.rect[1] === side || d.rect[3] === side) : d.axis === 'x' && (d.rect[0] === side || d.rect[2] === side))
    )
    .map(d => ({ d, span: (horiz ? [d.rect[0], d.rect[2]] : [d.rect[1], d.rect[3]]) satisfies [number, number] }))
    .filter(({ span: [a, b] }) => b > lo && a < hi);
}

// Every stretch of wall, as seen from inside its room:
// { x0, z0, x1, z1, nx, nz (pointing into the room), h, room, y0 }.
// Doorways leave holes; above each hole is a lintel from the door's height to the ceiling.
export function walls(): Wall[] {
  const out: Wall[] = [];
  ROOMS3.forEach((room, ri) => {
    room.rects.forEach((rect, k) => {
      const [x0, z0, x1, z1] = rect,
        others = room.rects.filter((_, j) => j !== k);
      // side: the fixed coordinate. horiz: the wall runs along x.
      const sides: [boolean, number, number, number, number][] = [
        [true, z0, x0, x1, 1],
        [true, z1, x0, x1, -1],
        [false, x0, z0, z1, 1],
        [false, x1, z0, z1, -1],
      ];
      for (const [horiz, side, lo, hi, n] of sides) {
        const doors = edgeDoors(DOORWAYS, ri, horiz, side, lo, hi);
        const doorSpans = doors.map(({ span }) => span);
        // Where another rect of the same room covers this edge there is no wall.
        const open = others
          .filter(([a0, b0, a1, b1]) => (horiz ? side > b0 && side < b1 : side > a0 && side < a1))
          .map(([a0, b0, a1, b1]): [number, number] => (horiz ? [a0, a1] : [b0, b1]));
        const seg = (a: number, b: number, y0: number, h: number) =>
          out.push(
            horiz ? { x0: a, z0: side, x1: b, z1: side, nx: 0, nz: n, y0, h, room: ri } : { x0: side, z0: a, x1: side, z1: b, nx: n, nz: 0, y0, h, room: ri }
          );
        for (const [a, b] of cut(lo, hi, [...doorSpans, ...open])) seg(a, b, 0, room.h);
        for (const { d, span } of doors) {
          const dh = d.h || DOOR_H;
          if (room.h > dh) seg(span[0], span[1], dh, room.h - dh);
        }
      }
    });
  });
  return out;
}

// Floor and ceiling pieces that do not overlap: { x0, z0, x1, z1, h, room }.
// Doorways come last with room -1 and their lintel height.
export function slabs(): Slab[] {
  const out: Slab[] = [];
  ROOMS3.forEach((room, ri) => {
    const done: Rect[] = [];
    for (const rect of room.rects) {
      let pieces: Rect[] = [rect];
      for (const [a0, b0, a1, b1] of done)
        pieces = pieces.flatMap(([x0, z0, x1, z1]): Rect[] => {
          if (a1 <= x0 || a0 >= x1 || b1 <= z0 || b0 >= z1) return [[x0, z0, x1, z1]];
          const cx0 = Math.max(x0, a0),
            cx1 = Math.min(x1, a1);
          return (
            [
              [x0, z0, cx0, z1],
              [cx1, z0, x1, z1],
              [cx0, z0, cx1, Math.max(z0, b0)],
              [cx0, Math.min(z1, b1), cx1, z1],
            ] as Rect[]
          ).filter(([p, q, s, t]) => s - p > 0.01 && t - q > 0.01);
        });
      done.push(rect);
      for (const [x0, z0, x1, z1] of pieces) out.push({ x0, z0, x1, z1, h: room.h, room: ri });
    }
  });
  for (const d of DOORWAYS) out.push({ x0: d.rect[0], z0: d.rect[1], x1: d.rect[2], z1: d.rect[3], h: d.h || DOOR_H, room: -1, door: d });
  return out;
}

/* ---------- finding a way ---------- */
// Waypoints: a couple per room, one on each side of every doorway, and one off
// each corner of every obstacle, so a route can bend round whatever props are
// added. Two waypoints are joined when a mascot can walk straight between them.

// [room, x, z]
export const EXTRA_NODES: [number, number, number][] = [
  // beyond one in the middle of each rect
  [0, 13, 8],
  [0, 24, 8],
  [1, 31, 3],
  [1, 39, 8],
  [2, 3, 21],
  [2, 8, 14],
  [3, 15, 14],
  [3, 24, 22],
  [3, 24, 14],
  [3, 15, 22],
  [4, 31, 14],
  [4, 39, 22],
  [4, 39, 14],
  [5, 4, 28],
  [5, 4, 40.5],
  [6, 16, 31],
  [6, 29, 27.5],
  [7, 38, 28],
  [7, 38, 40.5],
  [9, 17, 38.5],
  [9, 25, 38.5],
  [9, 21, 42],
];
let NAV: Nav | null = null;
function buildNav(): Nav {
  const nodes: NavNode[] = [],
    gap = MASCOT_R + 0.2;
  const add = (x: number, z: number, room: number) => {
    if (room >= 0 && walkable(x, z, MASCOT_R)) nodes.push({ x, z, room });
  };
  ROOMS3.forEach((room, ri) => {
    room.rects.forEach(([x0, z0, x1, z1]) => {
      add((x0 + x1) / 2, (z0 + z1) / 2, ri);
    });
  });
  for (const [room, x, z] of EXTRA_NODES) add(x, z, room);
  for (const [x0, z0, x1, z1] of OBSTACLES)
    for (const [x, z] of [
      [x0 - gap, z0 - gap],
      [x1 + gap, z0 - gap],
      [x0 - gap, z1 + gap],
      [x1 + gap, z1 + gap],
    ] as const)
      add(x, z, roomAt(x, z));
  const links: NavLink[][] = nodes.map(() => []);
  // Every waypoint gets its list of links as it is added, so links[i] is there for every node index i.
  const join = (i: number, j: number, extra: { key?: DoorKey | undefined; duct: boolean }) => {
    const a = defined(nodes[i], `waypoint ${i}`),
      b = defined(nodes[j], `waypoint ${j}`),
      d = hypot(a.x - b.x, a.z - b.z);
    defined(links[i], `waypoint ${i}'s links`).push({ to: j, d, ...extra });
    defined(links[j], `waypoint ${j}'s links`).push({ to: i, d, ...extra });
  };
  const sameRoom = nodes.length;
  for (const d of DOORWAYS) {
    const [x0, z0, x1, z1] = d.rect,
      cx = (x0 + x1) / 2,
      cz = (z0 + z1) / 2;
    const first = nodes.length;
    // How far each side's waypoint stands from the doorway: nearer if a prop is in the way.
    const at = (lo: number, sign: number) => {
      for (const out of [1.5, 1, 2.2, 0.75]) {
        const v = lo + sign * out;
        if (d.axis === 'x' ? clear(v, cz, cx, cz, MASCOT_R) : clear(cx, v, cx, cz, MASCOT_R)) return v;
      }
      return lo + sign * 1.5;
    };
    // the lower-coordinate side belongs to whichever room is on that side
    const { rects } = defined(ROOMS3[d.a], `room ${d.a}`),
      lowIsA = d.axis === 'x' ? rects.some(r => r[2] <= x0 + 0.01 && r[1] <= cz && r[3] >= cz) : rects.some(r => r[3] <= z0 + 0.01 && r[0] <= cx && r[2] >= cx);
    const lowRoom = lowIsA ? d.a : d.b,
      highRoom = lowIsA ? d.b : d.a;
    if (d.axis === 'x') nodes.push({ x: at(x0, -1), z: cz, room: lowRoom, door: d }, { x: at(x1, 1), z: cz, room: highRoom, door: d });
    else nodes.push({ x: cx, z: at(z0, -1), room: lowRoom, door: d }, { x: cx, z: at(z1, 1), room: highRoom, door: d });
    links.push([], []);
    join(first, first + 1, { key: d.key, duct: d.a === DUCTS || d.b === DUCTS });
  }
  for (const [i, a] of nodes.entries())
    for (const [j, b] of nodes.entries()) {
      if (j <= i || a.room !== b.room || (i >= sameRoom && j >= sameRoom && a.door === b.door)) continue;
      if (clear(a.x, a.z, b.x, b.z, MASCOT_R)) join(i, j, { duct: a.room === DUCTS });
    }
  return { nodes, links };
}
export const nav = (): Nav => {
  NAV ||= buildNav();
  return NAV;
};

// The nearest waypoint that a walker of radius r can reach in a straight line: one of the dozen nearest, or failing that the nearest.
// ducts: false leaves out the waypoints inside the ducts, for a walker that cannot go in. Undefined when there is no
// waypoint it may use at all.
function nearestNode(x: number, z: number, doors: Doors | undefined, ducts: boolean | undefined, r: number): number | undefined {
  const { nodes } = nav(),
    tried: number[] = [];
  for (let k = 0; k < 12; k++) {
    let best = -1,
      bestNode: NavNode | undefined,
      bd = 1e9;
    for (const [i, n] of nodes.entries()) {
      const d = hypot(n.x - x, n.z - z);
      if (d < bd && (ducts || n.room !== DUCTS) && !tried.includes(i)) {
        bd = d;
        best = i;
        bestNode = n;
      }
    }
    if (!bestNode) break;
    if (clear(x, z, bestNode.x, bestNode.z, r, doors)) return best;
    tried.push(best);
  }
  return tried[0];
}

// A route from one point to another as a list of points to walk to, ending
// at the goal. opts.doors: shut doors block the way. opts.ducts: may it use
// the ducts. opts.r: the walker's radius, a mascot's unless given. Returns
// { path, blocked } where blocked is the key of the shut door the route stops
// in front of, when there is no open way. An empty path with nothing blocked
// means there is no way at all. opts.direct: no going round a shut door by another way.
export function route(ax: number, az: number, bx: number, bz: number, opts: RouteOptions = {}): Route {
  const { nodes, links } = nav(),
    r = opts.r || MASCOT_R;
  if (clear(ax, az, bx, bz, r, opts.doors)) return { path: [{ x: bx, z: bz }] };
  const from = nearestNode(ax, az, opts.doors, opts.ducts, r),
    goal = nearestNode(bx, bz, opts.doors, opts.ducts, r);
  if (from === undefined || goal === undefined) return { path: [] };
  const point = (i: number): Point => {
    const n = defined(nodes[i], 'a waypoint on the route');
    return { x: n.x, z: n.z };
  };
  // dist and prev hold, for each waypoint, how far it is from `from` and the waypoint before it on the way there:
  // FAR and NONE until the search reaches it. Read past their end, they say the same.
  const FAR = 1e9,
    NONE = -1;
  const search = (respectDoors: boolean) => {
    const n = nodes.length,
      dist = new Float64Array(n).fill(FAR),
      prev = new Int16Array(n).fill(NONE),
      via: (NavLink | null)[] = new Array(n).fill(null),
      done = new Uint8Array(n);
    dist[from] = 0;
    for (;;) {
      let u = -1,
        ud = FAR;
      // An index loop: an entries() iterator over the typed array made route() five times slower.
      for (let i = 0; i < n; i++) {
        const d = dist[i] ?? FAR;
        if (!done[i] && d < ud) {
          ud = d;
          u = i;
        }
      }
      if (u < 0 || u === goal) break;
      done[u] = 1;
      for (const l of defined(links[u], "a waypoint's links")) {
        if (l.duct && !opts.ducts) continue;
        if (respectDoors && l.key && opts.doors?.[l.key]) continue;
        if (ud + l.d < (dist[l.to] ?? FAR)) {
          dist[l.to] = ud + l.d;
          prev[l.to] = u;
          via[l.to] = l;
        }
      }
    }
    if ((dist[goal] ?? FAR) >= FAR) return null;
    const ids: number[] = [];
    for (let i = goal; i >= 0; i = prev[i] ?? NONE) ids.unshift(i);
    return { ids, via };
  };
  // Skip the first waypoints if a later one is already in a straight clear line. Without this on a blocked route, a
  // mascot just past a waypoint on its way to a shut door is sent back to it, then on again at the next ask, and
  // paces there instead of reaching the door.
  const skipPassed = (path: Point[]) => {
    for (let next = path[1]; next && clear(ax, az, next.x, next.z, r, opts.doors); next = path[1]) path.shift();
    return path;
  };
  let found = opts.direct ? null : search(true);
  if (!found) {
    found = search(false);
    if (!found) return { path: [] };
    const { ids, via } = found;
    // Stop at the near side of the first shut door on the way. Never at k = 0, where via[from] is null. Without
    // direct, search(true) failed, so there is one.
    const stop = ids.findIndex((id, k) => {
      const key = via[id]?.key;
      return k > 0 && key && opts.doors?.[key];
    });
    if (stop > 0) return { path: skipPassed(ids.slice(0, stop).map(point)), blocked: via[defined(ids[stop], 'the shut door on the way')]?.key };
  }
  const path = found.ids.map(point);
  path.push({ x: bx, z: bz });
  return { path: skipPassed(path) };
}
