// The fault minigames: a panel over the bottom half of the screen while a
// guard has their hands in a breaker box. The room stays in view above it and
// the mouse still looks round, but the guard cannot walk and their torch hangs
// at the floor (sim.ts beamOn), so the room is something you glance at.
//
// Three kinds, by the fault's k (F.FIX gives the seconds each is tuned to):
//   0 breaker: flip the tripped switches back in the order on their tags
//   1 wires:   join each loose wire on the left to its colour on the right
//   2 valve:   hold to open the valve and keep the needle in the green
//
// Everything works from the keyboard (W A S D or the number keys to choose,
// E or Space to act, X or Esc to let go), a gamepad (stick or d-pad, A, B) and
// touch (tap the parts). The room is told only when the job is done.
// The panel reads no keyboard or gamepad input of its own: player.ts reads it
// all and hands the box its share through key(), keyUp() and pad().
//
// The rules themselves are in task-jobs.ts, which the headset's panel (vr/task.ts) shares; this file only shows
// them as HTML.
import { defined } from '@thick-shift/sim/check';
import { BOXES, ROOMS3 } from '@thick-shift/sim/map';
import { query } from '../dom';
import * as rules from './task-jobs';
import { VALVE, WIRES } from './task-jobs';

const KIND = ['Reset the breaker', 'Reconnect the wires', 'Bleed the valve'];
// What a fault of kind k (Fault.k) asks of the guard. The sim only makes kinds 0 to 2.
export const faultName = (k: number): string => defined(KIND[k], `fault kind ${k}`);

// One minigame while it is up: its rules (task-jobs.ts, shared with the headset's panel) and how it is shown here.
interface Job {
  rules: rules.Job;
  help: string;
  draw(): void;
  tap(e: MouseEvent): void;
  tick?(dt: number): void;
}

export function createTask(root: HTMLElement) {
  const panel = document.createElement('div');
  panel.className = 'ts-f-task';
  panel.hidden = true;
  panel.innerHTML = `<div class="ts-f-task-head"><b></b><span></span><button class="btn btn-ghost is-sm" data-task="quit"><kbd class="ts-key">X</kbd><span>Let go</span></button></div><div class="ts-f-task-body"></div><div class="ts-f-task-help"></div>`;
  root.append(panel);
  const title = query(panel, 'b'),
    where = query(panel, '.ts-f-task-head > span'),
    body = query(panel, '.ts-f-task-body'),
    help = query(panel, '.ts-f-task-help');
  let job: Job | null = null,
    onDone: (() => void) | null = null,
    onQuit: (() => void) | null = null;

  const buzz = (): void => {
    panel.classList.remove('is-wrong');
    void panel.offsetWidth;
    panel.classList.add('is-wrong');
  };

  /* ---------- the three jobs ---------- */

  // Each wraps its rules in { draw(), tap(e), tick(dt) } and the help line. The rules call draw() when they change.
  function breaker(): Job {
    const j = rules.breaker({ buzz, draw });
    function draw(): void {
      body.innerHTML = `<div class="ts-tk-breaker">${j.up.map((on, i) => `<button class="ts-tk-switch${on ? ' is-up' : ''}${i === j.sel ? ' is-sel' : ''}" data-i="${i}"><i></i><span>${on ? '' : j.order.indexOf(i) + 1}</span><small>${i + 1}</small></button>`).join('')}</div>`;
    }
    return {
      rules: j,
      help: 'Flip the tripped switches up in the order on their tags. <kbd class="ts-key">A</kbd><kbd class="ts-key">D</kbd> or <kbd class="ts-key">1</kbd>–<kbd class="ts-key">5</kbd> to choose, <kbd class="ts-key">E</kbd> to flip.',
      draw,
      tap(e: MouseEvent) {
        const b = e.target instanceof Element && e.target.closest<HTMLElement>('[data-i]');
        if (b) j.pick(Number(b.dataset.i));
      },
    };
  }

  function wires(): Job {
    const j = rules.wires({ buzz, draw });
    // Wires are joined in WIRES order, so the joined ones are drawn in the order they went in.
    function draw(): void {
      const now = j.live(),
        { joined, right, socket } = j;
      body.innerHTML = `<div class="ts-tk-wires"><div>${WIRES.map(({ w, c }) => `<span class="ts-tk-end${joined.has(w) ? ' is-joined' : w === now ? ' is-live' : ''}" style="--c:${c}"></span>`).join('')}</div>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${WIRES.filter(({ w }) => joined.has(w))
          .map(
            ({ w, c }) =>
              `<path d="M0 ${12.5 + w * 25} C50 ${12.5 + w * 25} 50 ${12.5 + socket(w) * 25} 100 ${12.5 + socket(w) * 25}" stroke="${c}" stroke-width="5" fill="none" vector-effect="non-scaling-stroke"/>`
          )
          .join('')}</svg>
        <div>${right.map(({ w, c, name }, s) => `<button class="ts-tk-end is-socket${joined.has(w) ? ' is-joined' : ''}${s === j.sel ? ' is-sel' : ''}" style="--c:${c}" data-s="${s}" aria-label="${name}"><small>${s + 1}</small></button>`).join('')}</div></div>`;
    }
    return {
      rules: j,
      help: 'Join the lit wire to its colour. <kbd class="ts-key">W</kbd><kbd class="ts-key">S</kbd> or <kbd class="ts-key">1</kbd>–<kbd class="ts-key">4</kbd> to choose, <kbd class="ts-key">E</kbd> to join.',
      draw,
      tap(e: MouseEvent) {
        const b = e.target instanceof Element && e.target.closest<HTMLElement>('[data-s]');
        if (b) j.pick(Number(b.dataset.s));
      },
    };
  }

  function valve(): Job {
    const j = rules.valve({ buzz, draw: () => {} });
    let needle: HTMLElement, fill: HTMLElement, dial: HTMLElement;
    function draw(): void {
      body.innerHTML = `<div class="ts-tk-valve"><div class="ts-tk-dial"><i class="ts-tk-band" style="--a:${VALVE.band[0]};--b:${VALVE.band[1]}"></i><i class="ts-tk-needle"></i></div><div class="ts-tk-fill"><i></i></div><button class="btn btn-secondary ts-tk-hold" data-hold>Hold</button></div>`;
      dial = query(body, '.ts-tk-dial');
      needle = query(body, '.ts-tk-needle');
      fill = query(body, '.ts-tk-fill i');
      const hold = query(body, '[data-hold]');
      hold.addEventListener('pointerdown', e => {
        e.preventDefault();
        j.held = true;
      });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel'])
        hold.addEventListener(ev, () => {
          j.held = false;
        });
    }
    return {
      rules: j,
      help: 'Hold <kbd class="ts-key">E</kbd> to open the valve. Keep the needle in the green until the bar fills. Too far and it blows back.',
      draw,
      tap() {},
      tick(dt: number) {
        j.tick(dt);
        needle.style.rotate = `${-120 + j.p * 240}deg`;
        fill.style.width = `${Math.min(1, j.inBand / VALVE.need) * 100}%`;
        dial.dataset.state = j.zone;
      },
    };
  }

  /* ---------- input ---------- */

  const KEY_DIR: Record<string, [number, number]> = { KeyW: [0, -1], KeyS: [0, 1], KeyA: [-1, 0], KeyD: [1, 0] };
  panel.addEventListener('click', e => {
    if (e.target instanceof Element && e.target.closest('[data-task="quit"]')) {
      quit();
      return;
    }
    if (job) {
      job.tap(e);
      check();
    }
  });

  function check(): void {
    if (job?.rules.done) {
      const done = onDone;
      close();
      done?.();
    }
  }
  function quit(): void {
    const q = onQuit;
    close();
    q?.();
  }
  function close(): void {
    job = null;
    onDone = onQuit = null;
    panel.hidden = true;
    panel.classList.remove('is-wrong');
  }

  return {
    // i: the box; k: the kind. done: called once the job is finished; quit: when the guard lets go.
    open(i: number, k: number, done: () => void, quit_: () => void): void {
      job = defined([breaker, wires, valve][k], `fault kind ${k}`)();
      onDone = done;
      onQuit = quit_;
      title.textContent = faultName(k);
      where.textContent = ROOMS3[defined(BOXES[i], `box ${i}`).room]?.name || '';
      help.innerHTML = job.help;
      job.draw();
      panel.hidden = false;
    },
    close,
    // Keyboard: a key going down, by KeyboardEvent.code. True when the box took it, and then it is not the guard's.
    // X and Esc let go. A held key's repeats are not taken: nothing here repeats, and the valve reads E as held from
    // its press to its keyUp.
    key(code: string, repeat: boolean): boolean {
      if (!job) return false;
      if (code === 'KeyX' || code === 'Escape') {
        quit();
        return true;
      }
      if (repeat) return false;
      if (KEY_DIR[code]) job.rules.move(...KEY_DIR[code]);
      else if (/^Digit[1-9]$/.test(code)) job.rules.pick(+code.slice(5) - 1);
      else if (code === 'KeyE' || code === 'Space') job.rules.act(true);
      else return false;
      check();
      return true;
    },
    keyUp(code: string): void {
      if (job && (code === 'KeyE' || code === 'Space')) job.rules.act(false);
    },
    // Gamepad: dir is [dx, dy] on a fresh press; a: the A button held; b: pressed this frame.
    pad(dir: [number, number] | null, a: boolean, aWas: boolean, b: boolean): void {
      if (!job) return;
      if (b) {
        quit();
        return;
      }
      if (dir) job.rules.move(...dir);
      if (a !== aWas) job.rules.act(a);
      check();
    },
    tick(dt: number): void {
      if (job?.tick) {
        job.tick(dt);
        check();
      }
    },
  };
}
