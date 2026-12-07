// The overlay screens around a night: title, lobby, and the cards between nights.
// Everything here is derived from game/client state once per frame.

import { clockF, GRADES, runResult } from '@thick-shift/sim';
import { DEFAULT_NAME, FINAL_NIGHT, MASC, NAME_MAX } from '@thick-shift/sim/config';
import type { Ending, Player, State } from '@thick-shift/sim/types';
import { unlockAudio } from './audio';
import { byId, esc } from './dom';
import { forgetMe, host, join, pickRun, send } from './net';
import type { BoardRow, CardMessage } from './protocol';
import { client, game, myPlayer, platform } from './state';
import { money, nightStub, runStub } from './stub';
import type { OverlayScreen } from './types';

const q = new URLSearchParams(location.search);

export const card = (body: string, footer = '', cls = ''): string =>
  `<div class="panel ts-card ${cls}"><div class="panel-body cn-stack cn-gap-16">${body}</div>${footer && `<div class="panel-footer cn-cluster">${footer}</div>`}</div>`;
// What net.ts has to say about the connection, on the cards and, during a night, over the game (syncOverlay).
const netBanner = (): string => (game.netNote ? `<div class="banner cn-tone-warning">${esc(game.netNote)}</div>` : '');

// The next night starts once everyone in the room has pressed for it (readyFloor in packages/sim/src/session.ts).
// Alone, the one press starts it, so the button says so. In a crew it says ready, and once pressed it takes that back.
function goButton(S: State, alone: string, crew: string): string {
  if (S.players.length < 2) return `<button class="btn btn-primary" id="go">${alone}</button>`;
  const mine = myPlayer(S)?.ready;
  if (mine) return `<button class="btn btn-secondary" id="wait">${mine === 'abandon' ? 'Take back my vote' : 'Not ready'}</button>`;
  return `<button class="btn btn-primary" id="go">${crew}</button>`;
}
// Giving up a run partway, from the 6 AM and flattened cards. Like the next night, it takes the whole room.
function abandonButton(S: State): string {
  if (S.players.length > 1 && myPlayer(S)?.ready) return '';
  return `<button class="btn btn-ghost is-danger" id="abandon">${S.players.length < 2 ? 'Abandon run' : 'Vote to abandon run'}</button>`;
}
// The mark on a ready guard's chip in the lobby.
const CHECK =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3 3 7-7"/></svg>';
// Who a crew is still waiting on, for the cards between nights.
function waiting(S: State): string {
  if (S.players.length < 2) return '';
  const name = (p: Player): string => (p.id === game.myId ? 'you' : esc(p.name));
  const quit = S.players.filter(p => p.ready === 'abandon');
  if (quit.length)
    return `<p class="cn-meta cn-m-0">${quit.map(name).join(', ')} voted to abandon the run and go back to the lobby. That happens when everyone does.</p>`;
  const names = S.players.filter(p => !p.ready).map(name);
  return `<p class="cn-meta cn-m-0">The night starts when everyone is ready. Waiting on ${names.join(', ')}.</p>`;
}

// The name a guard plays under, as the sim will keep it: Guard for none, and no longer than NAME_MAX.
export const guardName = (name: string): string => (name || DEFAULT_NAME).slice(0, NAME_MAX);
// What the title screen opens with, here and in an app's own (platform.title).
export const INTRO = `
      <h1 class="ts-logo">Thick Shift 3D</h1>
      <p class="lede cn-m-0">Midnight at the Mascot Depot</p>
      <p class="cn-meta cn-m-0">Keep the power on until 6 AM. The retired mascots are enormous, and at night they wander.</p>`;

// Wires a button the screen may or may not have.
function on(id: string, f: () => void): void {
  const el = document.getElementById(id);
  if (el) el.onclick = f;
}

/* ---------- screens ---------- */
// Each returns { key, html, wire }. The overlay only re-renders when key changes. An app can swap in its own title
// screen and lobby invite through platform (state.ts), built from the exported helpers here.

function titleScreen(): OverlayScreen {
  let savedName = '';
  try {
    savedName = localStorage.getItem('tsName') || '';
  } catch {
    /* storage blocked */
  }
  return {
    key: 'title',
    html: card(
      `${INTRO}
      <div class="field"><label for="nm">Your name</label><input id="nm" maxlength="${NAME_MAX}" placeholder="${DEFAULT_NAME}" value="${esc(savedName)}"></div>
      <div class="field"><label for="rc">Room code</label><input id="rc" maxlength="4" placeholder="To join a friend" autocapitalize="characters" value="${esc((q.get('room') || '').slice(0, 4))}"></div>`,
      '<button class="btn btn-primary" id="hb">Host a night</button><button class="btn btn-secondary" id="jb">Join room</button>'
    ),
    wire() {
      const begin = (then: () => void) => (): void => {
        unlockAudio();
        game.myName = guardName(byId('nm', HTMLInputElement).value);
        try {
          localStorage.setItem('tsName', game.myName);
        } catch {
          /* storage blocked */
        }
        then();
      };
      byId('hb').onclick = begin(host);
      byId('jb').onclick = begin(() => join(byId('rc', HTMLInputElement).value));
    },
  };
}

export function messageScreen(key: string, title: string, detail: string, back: boolean): OverlayScreen {
  return {
    key,
    html: card(
      `<h2 class="cn-title cn-m-0">${esc(title)}</h2>${detail ? `<p class="cn-meta cn-m-0">${esc(detail)}</p>` : ''}`,
      back ? '<button class="btn btn-secondary" id="back">Back</button>' : ''
    ),
    wire() {
      if (back) byId('back').onclick = () => location.reload();
    },
  };
}

// The whole loop, read in the lobby while the others join. The controls are on the click-to-play panel and the pause screen.
const RULES = [
  '<b>Fix faults.</b> Follow the yellow marks to the breaker box and press E.',
  '<b>Keep the power up.</b> Crank the generator in the booth. At zero, every door opens.',
  '<b>Torch the mascots.</b> The beam holds them back while the battery lasts.',
  "<b>Don't get touched.</b> A friend can peel you up. Everyone flat ends the night.",
];
// The stub of the night that just ended, the last in S.run (packages/sim/src/pay.ts). The room leaves S.run out of
// what it sends during a night, and sends all of S as the night ends.
function lastStub(S: State): string {
  const r = S.run?.at(-1);
  return r ? nightStub(r) : '';
}

function nightScreen(S: State): OverlayScreen {
  const names = S.players.map(p => p.name),
    who = names.map(esc).join(', ') || esc(game.myName);
  // The catch has the screen until client.holdUntil (see main.ts).
  const scaring = performance.now() < client.holdUntil;
  const ready = S.players.map(p => p.ready ?? '').join(',');
  const key = [S.phase, S.night, names.join(','), ready, game.netNote, scaring, S.run?.length, !!game.card, game.saved?.night, game.unlocked].join('|');
  const wire = (): void => {
    on('go', () => {
      unlockAudio();
      send({ t: 'go' });
    });
    on('wait', () => send({ t: 'wait' }));
    on('abandon', () => send({ t: 'abandon' }));
  };
  if (S.phase === 'lobby') {
    if (client.timecard && game.card) return timecardScreen(game.card, client.timecard);
    const link = `${location.origin}${location.pathname}?room=${S.code}`;
    // An app with its own way in (platform.invite) has no use for the code.
    const invite = platform.invite?.();
    const where = invite
      ? invite.html
      : `<div class="stat is-lg"><span>Room code</span><strong>${esc(S.code)}</strong></div>
        <p class="cn-meta cn-m-0">Friends join at<br><span class="cn-code ts-selectable">${esc(link)}</span></p>`;
    // The channel's saved run (game.saved), offered until someone takes it up. Once they have, the lobby carries it on
    // (pickupFloor), and anyone can go back to a new run.
    const saved = game.saved,
      [save, saveButton] = S.run?.length
        ? [`Carrying on this channel's saved run at night ${S.night}.`, '<button class="btn btn-secondary" id="fresh">New run instead</button>']
        : saved
          ? [
              `This channel has a run saved at night ${saved.night}, from ${new Date(saved.at).toLocaleDateString()}.`,
              `<button class="btn btn-secondary" id="resume">Continue at night ${saved.night}</button>`,
            ]
          : ['', ''];
    // A new run can start at any night the room has unlocked (the one after the furthest anyone there has survived).
    const nights = Array.from({ length: game.unlocked }, (_, i) => i + 1);
    const picker =
      !S.run?.length && game.unlocked > 1
        ? `<div class="cn-stack cn-gap-8"><span class="cn-meta">Start the run at</span><div class="segmented" id="nights">${nights
            .map(n => `<button data-v="${n}" aria-pressed="${n === S.night}"><b>Night ${n}</b></button>`)
            .join('')}</div>${S.night > 1 ? '<span class="cn-meta">A run that skips night 1 gets no run grade.</span>' : ''}</div>`
        : '';
    const wireLobby = (): void => {
      wire();
      invite?.wire?.();
      on('tc', () => (client.timecard = 'you'));
      on('resume', () => pickRun(true));
      on('fresh', () => pickRun(false));
      const picks = document.getElementById('nights');
      if (picks)
        picks.onclick = e => {
          const n = Number((e.target as Element).closest('button')?.dataset.v);
          if (n) pickRun(false, n);
        };
    };
    return {
      key,
      wire: wireLobby,
      html: card(
        `
        ${where}
        <div class="cn-cluster">${S.players
          .map(p => (p.ready ? `<span class="chip cn-text-green">${CHECK}${esc(p.name)}, ready</span>` : `<span class="chip">${esc(p.name)}</span>`))
          .join('')}</div>
        ${save && `<p class="cn-meta cn-m-0">${save}</p>`}
        ${picker}
        ${waiting(S)}
        <ul class="cn-meta cn-m-0 ts-rules">${RULES.map(r => `<li>${r}</li>`).join('')}</ul>
        ${netBanner()}`,
        goButton(S, `Start night ${S.night}`, `Ready for night ${S.night}`) +
          saveButton +
          (game.card ? '<button class="btn btn-secondary" id="tc">Timecard</button>' : '')
      ),
    };
  }
  if (S.phase === 'win') {
    // From the stub rather than S.tally, which a room saved before the pay stub has in an older shape.
    const flattened = Object.values(S.run?.at(-1)?.counts.guards ?? {}).some(g => g.flats.some(n => n > 0));
    const note = S.players.some(p => p.flat) ? 'Anyone still down gets back up at dawn.' : flattened ? 'Everyone made it back up.' : 'Nobody got flattened.';
    return {
      key,
      wire,
      html: card(
        `<h1 class="ts-logo">6 AM</h1><p class="lede cn-m-0">Night ${S.night} of ${FINAL_NIGHT} survived</p><p class="cn-meta cn-m-0">${note} Guards: ${who}</p>${lastStub(S)}${waiting(S)}${netBanner()}`,
        goButton(S, `Start night ${S.night + 1}`, `Ready for night ${S.night + 1}`) + abandonButton(S)
      ),
    };
  }
  if (S.phase === 'won') {
    // A run that started at night 1 adds up; one that did not shows its last night.
    const run = runResult(S.run ?? []);
    return {
      key,
      wire,
      html: card(
        `
      ${ENDS[S.ending ?? 'fire'](S.night)}
      <p class="cn-meta cn-m-0">Guards: ${who}</p>
      ${run ? runStub(run) : lastStub(S)}
      <p class="cn-meta cn-m-0">${S.deaths ? `The whole crew went down ${S.deaths === 1 ? 'once' : `${S.deaths} times`} along the way.` : 'The whole crew never went down at once.'}</p>
      ${waiting(S)}
      ${netBanner()}`,
        goButton(S, 'Start over from night 1', 'Ready to start over')
      ),
    };
  }
  if (S.phase === 'dead' && !scaring)
    return {
      key,
      wire,
      html: card(
        `<h1 class="ts-logo ts-logo-bad">Flattened</h1><p class="lede cn-m-0">Everyone is on the floor. ${esc(S.killer === -1 ? 'Something' : MASC[S.killer].name)} got the last of you.</p><p class="cn-meta cn-m-0">Night ${S.night}, ${clockF(S)}. The stub is docked, and the night starts again.</p>${lastStub(S)}${waiting(S)}${netBanner()}`,
        goButton(S, `Retry night ${S.night}`, `Ready to retry night ${S.night}`) + abandonButton(S),
        'ts-card-slow'
      ),
    };
  return { key, html: '' };
}

// The end card's heading and first line for each way a run ends (the sim's ending.ts).
const ENDS: Record<Ending, (night: number) => string> = {
  fire: night =>
    `<h1 class="ts-logo ts-logo-bad">Burned down</h1><p class="lede cn-m-0">At 6 AM on night ${night} the breaker boxes went one after another. The Mascot Depot burned down with the night team inside.</p>`,
  flowers: () =>
    `<h1 class="ts-logo">Shift over</h1><p class="lede cn-m-0">You walked all ${FINAL_NIGHT} nights at the Mascot Depot and put Wes's log back together. In the morning you took flowers to his grave, beside Amy's.</p>`,
};

/* ---------- the timecard ---------- */
// A signed-in player's record and their server's board, opened from the lobby (worker/records.ts keeps them).

const hours = (s: number): string => (s < 3600 ? `${Math.floor(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
const TABS = [
  ['you', 'Your timecard'],
  ['server', 'This server'],
] as const;

function yourCard(c: CardMessage): string {
  const me = c.me;
  if (!me) return '<p class="cn-meta cn-m-0">No record yet. It starts with your first night.</p>';
  const stat = (label: string, value: string | number, note = ''): string =>
    `<div class="stat"><span>${label}</span><strong class="cn-tabular">${value}</strong>${note && `<p>${note}</p>`}</div>`;
  return `<div class="cn-grid-3">
    ${stat('On shift', hours(me.shift), me.lobby ? `And ${hours(me.lobby)} in the lobby` : '')}
    ${stat('Nights survived', me.survived, `Of ${me.nights} played`)}
    ${stat('Best grade', GRADES[me.bestRank] ?? '–')}
    ${stat('Furthest night', me.bestNight || '–')}
    ${stat('Runs finished', me.runs)}
    ${stat('Best run', me.bestRun === null ? '–' : money(me.bestRun))}
  </div>
  <dl class="kv cn-m-0">${MASC.map((m, i) => `<dt>Flattened by ${esc(m.name)}</dt><dd class="cn-tabular">${me.flats[i]}</dd>`).join('')}</dl>`;
}

function serverBoard(board: BoardRow[]): string {
  if (!board.length) return '<p class="cn-meta cn-m-0">Nobody has a record on this server yet.</p>';
  const rows = board.map(
    (b, i) =>
      `<tr><td data-label="#" class="cn-tabular">${i + 1}</td><td data-label="Guard">${esc(b.name)}</td><td data-label="On shift" class="cn-tabular">${hours(b.shift)}</td><td data-label="Nights survived" class="cn-tabular">${b.survived}</td><td data-label="Best run" class="cn-tabular cn-text-right">${b.bestRun === null ? '–' : money(b.bestRun)}</td></tr>`
  );
  return `<div class="table-scroll"><table class="data-table"><thead><tr><th>#</th><th>Guard</th><th>On shift</th><th>Nights survived</th><th class="cn-text-right">Best run</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

// The screen's key changes with each card the room sends, which replaces game.card.
let cardSeen: CardMessage | null = null,
  cardN = 0;
function timecardScreen(c: CardMessage, picked: 'you' | 'server'): OverlayScreen {
  if (c !== cardSeen) {
    cardSeen = c;
    cardN++;
  }
  // A card with no board (a browser's own, or a game outside a server) has only the one tab.
  const tab = c.board ? picked : 'you',
    clearing = tab === 'you' && !!c.me && client.clearing;
  const tabs = c.board
    ? `<div class="segmented" id="tc-tabs">${TABS.map(([v, label]) => `<button data-v="${v}" aria-pressed="${v === tab}"><b>${label}</b></button>`).join('')}</div>`
    : '';
  const clear = clearing
    ? '<button class="btn btn-ghost is-danger" id="tc-yes">Clear it for good</button><button class="btn btn-secondary" id="tc-no">Keep it</button>'
    : tab === 'you' && c.me
      ? '<button class="btn btn-ghost is-danger" id="tc-clear">Clear my record</button>'
      : '';
  return {
    key: `timecard|${tab}|${clearing}|${cardN}`,
    html: card(
      `<h2 class="cn-title cn-m-0">Timecard</h2>${tabs}${tab === 'server' && c.board ? serverBoard(c.board) : yourCard(c)}`,
      `<button class="btn btn-secondary" id="tc-back">Back</button>${clear}`
    ),
    wire() {
      if (tabs)
        byId('tc-tabs').onclick = e => {
          const v = (e.target as Element).closest('button')?.dataset.v;
          if (v === 'you' || v === 'server') client.timecard = v;
          client.clearing = false;
        };
      byId('tc-back').onclick = () => {
        client.timecard = null;
        client.clearing = false;
      };
      if (clearing) {
        byId('tc-no').onclick = () => (client.clearing = false);
        byId('tc-yes').onclick = () => {
          forgetMe();
          client.clearing = false;
        };
      } else if (clear) byId('tc-clear').onclick = () => (client.clearing = true);
    },
  };
}

function currentScreen(): OverlayScreen {
  if (game.error) return messageScreen(`error:${game.error.title}`, game.error.title, game.error.detail, true);
  if (game.S) return nightScreen(game.S);
  if (game.joining) return messageScreen('joining', platform.fixedRoom ? 'Joining the night…' : `Connecting to room ${game.code}…`, '', false);
  return platform.title ? platform.title() : titleScreen();
}

// During a night the overlay is empty, so a note about the connection goes in a strip over the game instead.
let strip: HTMLElement | null = null;
function syncStrip(): void {
  const text = game.S?.phase === 'play' ? game.netNote : '';
  if (!strip) {
    if (!text) return;
    strip = document.createElement('div');
    strip.className = 'banner cn-tone-warning ts-net';
    document.body.append(strip);
  }
  strip.hidden = !text;
  if (strip.textContent !== text) strip.textContent = text;
}

let shownKey: string | null = null;
export function syncOverlay(): void {
  syncStrip();
  const s = currentScreen();
  if (s.key === shownKey) return;
  shownKey = s.key;
  const ui = byId('ui'); // the page's overlay, in index.html
  ui.hidden = !s.html;
  ui.innerHTML = s.html;
  if (s.html && s.wire) s.wire();
}
