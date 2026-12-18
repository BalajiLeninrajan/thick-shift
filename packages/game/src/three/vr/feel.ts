// The night in the hands, in a headset: the controllers' rumble (vr.ts buzz) for what the player would feel rather
// than see. A heartbeat in both hands while something hunts close, quickening as it closes in; the catch as a hard
// jolt on its own cues (actors/scare.ts); a thump for a fault breaking out, a door being banged on, the generator
// boiling over or a breaker shorting near enough to hear; a kick when a mascot finds this guard in a locker or startles
// them at a box; a lift when someone peels them up; a double tap when their Mini Biggs hits a mascot; the booth phone's
// buzz for whoever is near the desk; and the torch stuttering in the right hand while its battery is nearly gone.
//
// Each is short. A rumble left on is tiring to hold and flattens the controller's battery, so nothing here runs for
// long, and the heartbeat only beats when there is something to be scared of. What the player does with their own
// hands (a throw let go, the crank's ticks, a peel, the torch docked) rumbles from player.ts instead.
//
// Events are read as sound.ts reads them: once each, by id, and none from before this was made. Nothing happens
// outside a session.

import { DESK, dist, doorwayOf, GENERATOR, rectMid } from '@thick-shift/sim/map';
import type { Point, State } from '@thick-shift/sim/types';
import { game, myPlayer } from '../../state';
import type { Me } from '../../types';
import { CUES } from '../actors/scare';
import type { Hand, VR } from '../vr';

type Where = Hand | 'both';
// One rumble waiting its turn: at, performance.now() milliseconds.
interface Kick {
  at: number;
  h: Where;
  s: number;
  ms: number;
}

// The heartbeat: below `from` threat there is none. Its period runs from `slow` to `fast` milliseconds as the threat
// goes to 1, each beat a lub then, `gap` milliseconds after, a softer dub.
const HEART = { from: 0.15, slow: 1100, fast: 450, gap: 130, lub: 35, dub: 30 };
// How far away (metres) a thing still rumbles, falling off to nothing there.
const NEAR = { fault: 14, bang: 10, boil: 8, phone: 7 };
// The torch's stutter: a flutter of three faint ticks in the right hand this often (ms) while the battery is under
// `low`, as the beam does (player.ts, which stutters it under the same 0.15).
const STUTTER = { low: 0.15, every: 1600, tick: 22, gap: 70, s: 0.14 };
const LATE = 150; // milliseconds a rumble may come late before it is dropped

export function createVRFeel(vr: VR) {
  let queue: Kick[] = [],
    lastEv = -1,
    beatAt = 0,
    stutterAt = 0,
    wasScared = false;
  const kick = (at: number, h: Where, s: number, ms: number): void => {
    queue.push({ at, h, s, ms });
  };
  // Stronger the nearer: s at the spot, nothing at `far` metres.
  const near = (me: Me, p: Point, far: number, s: number): number => s * Math.max(0, 1 - dist(me, p) / far);
  const mine = (id: string): boolean => id === game.myId;

  return {
    // Every frame of a night on the floor. fear: app.ts's threat, 0 to 1. scared: the catch has this guard.
    update(S: State, me: Me, now: number, fear: number, scared: boolean): void {
      // Made part way through a night: what has happened has happened.
      if (lastEv < 0) lastEv = S.evId;
      const fresh = S.evs.filter(e => e.id > lastEv);
      lastEv = fresh.at(-1)?.id ?? lastEv;
      if (!vr.active) {
        queue = [];
        wasScared = scared;
        return;
      }

      // The catch, on the same cues as the jumpscare's sound and picture: the grab, the face, the bite, the drop and
      // the floor.
      if (scared && !wasScared) {
        queue = [];
        const at = (cue: number): number => now + cue * 1000;
        kick(at(CUES.grab), 'both', 1, 140);
        kick(at(CUES.face), 'both', 0.6, 80);
        kick(at(CUES.bite), 'both', 1, 240);
        kick(at(CUES.drop), 'both', 0.7, 140);
        kick(at(CUES.floor), 'both', 0.45, 110);
      }
      wasScared = scared;

      if (S.phase === 'play' && !scared)
        for (const e of fresh) {
          switch (e.type) {
            case 'fault':
            case 'short': {
              const s = near(me, e.x, NEAR.fault, e.type === 'short' ? 0.7 : 0.45);
              if (s > 0.05) kick(now, 'both', s, e.type === 'short' ? 120 : 80);
              break;
            }
            case 'bang': {
              const s = near(me, rectMid(doorwayOf(e.x).rect), NEAR.bang, 0.6);
              if (s > 0.05) kick(now, 'both', s, 70);
              break;
            }
            case 'overheat': {
              // Hardest in the hands on its handle.
              const s = me.act === 'crank' ? 0.8 : near(me, GENERATOR, NEAR.boil, 0.5);
              if (s > 0.05) kick(now, 'both', s, 260);
              break;
            }
            case 'found':
              if (mine(e.x.id)) kick(now, 'both', 0.9, 200);
              break;
            case 'startle':
              if (mine(e.x.id)) kick(now, 'both', 0.8, 180);
              break;
            case 'peel':
              // Lifted off the floor by someone else: a soft heave.
              if (mine(e.x.id) && !mine(e.x.by)) {
                kick(now, 'both', 0.25, 90);
                kick(now + 160, 'both', 0.35, 120);
              }
              break;
            case 'bonk':
              if (mine(e.x.by)) {
                kick(now, 'both', 0.5, 50);
                kick(now + 110, 'both', 0.5, 50);
              }
              break;
            case 'lastlight':
              if (mine(e.x.id)) kick(now, 'right', 0.7, 160);
              break;
            case 'phone':
              // Like a phone on silent, for whoever is near the desk.
              if (dist(me, DESK) < NEAR.phone) for (let k = 0; k < 2; k++) kick(now + k * 140, 'both', 0.3, 70);
              break;
          }
        }

      // The heartbeat, while something hunts close and the guard is up to feel it.
      if (S.phase === 'play' && !scared && !me.flat && fear > HEART.from) {
        const k = (fear - HEART.from) / (1 - HEART.from),
          period = HEART.slow + (HEART.fast - HEART.slow) * k;
        if (now - beatAt >= period) {
          beatAt = now;
          const s = 0.15 + 0.35 * k;
          kick(now, 'both', s, HEART.lub);
          kick(now + HEART.gap, 'both', s * 0.6, HEART.dub);
        }
      }

      // The torch stuttering on its last bar.
      const bat = myPlayer(S)?.bat ?? 1;
      if (S.phase === 'play' && me.on && !me.flat && bat > 0 && bat < STUTTER.low && now - stutterAt >= STUTTER.every) {
        stutterAt = now;
        for (let k = 0; k < 3; k++) kick(now + k * STUTTER.gap, 'right', STUTTER.s, STUTTER.tick);
      }

      // Whatever is due. A pulse replaces the one before it on the controller, so they are spaced, never stacked, and
      // one a slow frame left more than LATE behind is dropped rather than played on top of the next.
      if (!queue.length) return;
      const due = queue.filter(q => q.at <= now && q.at > now - LATE);
      queue = queue.filter(q => q.at > now);
      for (const q of due) vr.buzz(q.h, q.s, q.ms);
    },
  };
}
