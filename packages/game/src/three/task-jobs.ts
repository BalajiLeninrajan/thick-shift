// The rules of the three fault minigames, with nothing about how they are drawn. task.ts shows them as an HTML
// panel and vr/task.ts on a canvas in the headset; both hand in the same two hooks, so a wrong move buzzes and a
// change of state redraws in exactly the same places whichever panel is up.
//
//   0 breaker: flip the tripped switches back in the order on their tags (a wrong one trips them all again)
//   1 wires:   join each loose wire on the left to its colour on the right, in WIRES order
//   2 valve:   hold to open the valve and keep the needle in the green until the bar fills
//
// The jobs keep their state in plain public fields (sel, up, joined, p, ...) so a renderer can read them, and a
// pointer can set sel directly to choose a part without acting on it.

// w: the wire, its place on the left. c: its colour. name: what a screen reader says.
export const WIRES = [
  { w: 0, c: '#f38ba8', name: 'red' },
  { w: 1, c: '#f9e2af', name: 'yellow' },
  { w: 2, c: '#89b4fa', name: 'blue' },
  { w: 3, c: '#a6e3a1', name: 'green' },
];
export const VALVE = { rise: 0.9, fall: 1.1, wobble: 0.35, band: [0.58, 0.8] satisfies [number, number], need: 1.3 }; // per second; the green band; seconds in it

// A new list in random order. Each entry goes in at a random place among those already taken, which makes every
// order equally likely.
const shuffle = <T>(list: readonly T[]): T[] => {
  const out: T[] = [];
  for (const v of list) out.splice(Math.floor(Math.random() * (out.length + 1)), 0, v);
  return out;
};

// What a job tells the panel showing it. buzz: the guard did something wrong. draw: the state changed (the valve
// never calls it; its panel follows p every tick instead).
export interface JobHooks {
  buzz(): void;
  draw(): void;
}

// What every job answers to: a stick push, a number key or tap (pick: choose part i and act on it), the act button
// going down or up, and whether it is finished.
interface Rules {
  done: boolean;
  move(dx: number, dy: number): void;
  pick(i: number): void;
  act(down: boolean): void;
}

export interface Breaker extends Rules {
  kind: 0;
  n: number; // switches
  up: boolean[]; // which are on; the tripped ones are down
  order: number[]; // the tripped switches in the order their tags give
  sel: number;
  next: number; // how far through order the guard is
}
export interface Wires extends Rules {
  kind: 1;
  right: typeof WIRES; // the sockets on the right, top to bottom
  joined: Set<number>; // the wires (w) joined so far
  sel: number; // a socket
  live(): number | undefined;
  socket(w: number): number;
}
export interface Valve extends Rules {
  kind: 2;
  p: number; // where the needle is, 0 to 1 (past 1 it blows back)
  held: boolean;
  inBand: number; // seconds banked in the green
  t: number; // the wobble's clock
  zone: '' | 'ok' | 'high'; // the needle in the green, or past it, as of the last tick
  tick(dt: number): void;
}
export type Job = Breaker | Wires | Valve;

export function breaker(h: JobHooks): Breaker {
  const n = 5,
    tripped = shuffle([0, 1, 2, 3, 4]).slice(0, 3),
    order = shuffle(tripped);
  const up = Array.from({ length: n }, (_, i) => !tripped.includes(i));
  const flip = (i: number): void => {
    if (up[i]) return;
    if (i === order[j.next]) {
      up[i] = true;
      j.next++;
      j.done = j.next === order.length;
    } else {
      h.buzz();
      for (const k of order.slice(0, j.next)) up[k] = false;
      j.next = 0;
    } // the wrong one trips them all again
    h.draw();
  };
  const j: Breaker = {
    kind: 0,
    n,
    up,
    order,
    sel: 0,
    next: 0,
    done: false,
    move(dx: number) {
      if (dx) {
        j.sel = (j.sel + dx + n) % n;
        h.draw();
      }
    },
    pick(i: number) {
      if (i < n) {
        j.sel = i;
        flip(i);
      }
    },
    act(down: boolean) {
      if (down) flip(j.sel);
    },
  };
  return j;
}

export function wires(h: JobHooks): Wires {
  const right = shuffle(WIRES),
    joined = new Set<number>();
  // slot: a socket on the right, 0 to 3 (pick checks it, and sel wraps).
  const join = (slot: number): void => {
    const w = right[slot]?.w;
    if (w !== undefined && w === j.live()) {
      joined.add(w);
      j.done = joined.size === 4;
    } else h.buzz();
    h.draw();
  };
  const j: Wires = {
    kind: 1,
    right,
    joined,
    sel: 0,
    done: false,
    // The wire to join next: the first not yet joined, or undefined once all four are.
    live: () => WIRES.find(({ w }) => !joined.has(w))?.w,
    // Where wire w's socket is on the right.
    socket: (w: number) => right.findIndex(r => r.w === w),
    move(_dx: number, dy: number) {
      if (dy) {
        j.sel = (j.sel + dy + 4) % 4;
        h.draw();
      }
    },
    pick(s: number) {
      if (s < 4) {
        j.sel = s;
        join(s);
      }
    },
    act(down: boolean) {
      if (down) join(j.sel);
    },
  };
  return j;
}

export function valve(h: JobHooks): Valve {
  const j: Valve = {
    kind: 2,
    p: 0,
    held: false,
    inBand: 0,
    t: Math.random() * 9,
    zone: '',
    done: false,
    move() {},
    pick() {},
    act(down: boolean) {
      j.held = down;
    },
    tick(dt: number) {
      j.t += dt;
      j.p += (j.held ? VALVE.rise : -VALVE.fall) * dt + Math.sin(j.t * 7.3) * Math.sin(j.t * 2.1) * VALVE.wobble * dt;
      if (j.p > 1) {
        j.p = 0.2;
        j.inBand = Math.max(0, j.inBand - 0.6);
        h.buzz();
      } // blew back
      j.p = Math.max(0, j.p);
      const ok = j.p > VALVE.band[0] && j.p < VALVE.band[1];
      j.inBand = Math.max(0, j.inBand + (ok ? dt : -dt * 0.5));
      j.done = j.inBand >= VALVE.need;
      j.zone = ok ? 'ok' : j.p >= VALVE.band[1] ? 'high' : '';
    },
  };
  return j;
}

// By fault kind (Fault.k).
export const JOBS = [breaker, wires, valve] as const;
