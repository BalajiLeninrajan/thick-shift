// The pay stub on the cards between nights (ui.ts): a night's lines, net pay, what was docked and the grade, one award
// per guard and the night drawn as a strip. And the run's total on the Shift over card. It reads the results the sim
// keeps in S.run (packages/sim/src/pay.ts); nothing here decides anything.

import { dockedOf, F, fullShift } from '@thick-shift/sim';
import { FINAL_NIGHT, MASC } from '@thick-shift/sim/config';
import type { Award, AwardKey, LineKey, NightResult, RunResult, StubLine } from '@thick-shift/sim/stats';
import { esc } from './dom';

// Cents as dollars, with a true minus for a deduction.
export const money = (cents: number): string => `${cents < 0 ? '−' : ''}$${(Math.abs(cents) / 100).toFixed(2)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const minutes = (m: number) => {
  const s = Math.round(m * 60);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} m ${s % 60} s`;
};
const each = (l: StubLine) => `${l.count} × ${money(Math.abs(l.rate))}`;

// What each line says, and how its count reads.
const LINE: Record<LineKey, { say: (l: StubLine) => string; count: (l: StubLine) => string }> = {
  base: { say: l => `Base pay, ${money(l.rate)} an hour`, count: l => `${l.count.toFixed(1)} h` },
  fixed: { say: () => 'Faults fixed', count: each },
  peels: { say: () => 'Peeled a colleague up', count: each },
  thrown: { say: () => 'Mini Biggs units thrown (merchandise)', count: each },
  burnt: { say: () => 'Faults left to burn (property damage)', count: each },
  capLost: { say: () => 'Max power lost', count: l => `${Math.round(l.count)}%` },
  flats: { say: () => 'Flattened (medical)', count: each },
  doors: { say: () => 'Booth doors shut (electricity)', count: l => minutes(l.count) },
  unfinished: { say: () => 'Shift not completed', count: l => `${plural(l.count, 'guard')} × ${money(Math.abs(l.rate))}` },
};

// What each award is called and what it was for.
const AWARD: Record<AwardKey, (a: Award) => [title: string, why: string]> = {
  electrician: () => ['Electrician of the night', 'Fixed the most faults.'],
  samaritan: () => ['Good Samaritan', 'Peeled up the most colleagues.'],
  potato: () => ['Booth potato', 'Most time in the booth with a door shut.'],
  bullseye: () => ['Bullseye', 'Bonked Greg mid-charge.'],
  shave: () => ['Close shave', 'Something got within arm’s length and didn’t get them.'],
  favourite: a => [`${a.by === undefined ? 'Somebody' : MASC[a.by].name.split(' ').pop()}’s favourite`, 'Flattened by the same one twice.'],
  fullHouse: () => ['Full house', 'Flattened by all four this run.'],
  lightsOff: () => ['Lights off', 'Never switched the torch on, and lasted the night.'],
  desk: () => ['Desk job', 'Over half the night at the cameras.'],
  returned: () => ['Returned to sender', 'Picked up three toys someone else threw.'],
  archivist: () => ['Archivist', "Found one of Wes's papers."],
};

// The same words as plain text, for the headset's card (three/vr/hud.ts), which draws on a canvas.
export const lineSays = (l: StubLine): string => LINE[l.key].say(l);
export const awardTitle = (a: Award): string => AWARD[a.key](a)[0];

/* ---------- the slip ---------- */
// Drawn as a payslip off a cheap payroll printer: continuous form paper with tractor holes down both sides, a form
// pre-printed in green, the figures typed over it in black, and the grade stamped on by hand afterwards.

// The slip's head: who it is from, what it is, and the fields of the period it covers.
function slipHead(title: string, fields: [label: string, value: string][]): string {
  return `<header class="ts-slip-head">
    <div class="ts-slip-firm"><b>Mascot Depot Ltd</b><span>Head Office · Payroll</span></div>
    <h2 class="ts-slip-title">${esc(title)}</h2>
  </header>
  <dl class="ts-slip-fields">${fields.map(([l, v]) => `<div><dt>${esc(l)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;
}

// One printed line: what it is, a dotted leader, its count and its amount.
const row = (what: string, count: string, amount: string, cls = ''): string =>
  `<tr${cls && ` class="${cls}"`}><td class="ts-slip-what"><span>${esc(what)}</span></td><td>${esc(count)}</td><td>${esc(amount)}</td></tr>`;

// The night's lines, payments over deductions, each group with its total.
function lineTable(lines: readonly StubLine[]): string {
  const sum = (ls: readonly StubLine[]) => ls.reduce((n, l) => n + l.cents, 0);
  const group = (head: string, ls: readonly StubLine[], total: string) =>
    ls.length
      ? `<tbody><tr class="ts-slip-sub"><th colspan="3" scope="rowgroup">${head}</th></tr>${ls
          .map(l => row(LINE[l.key].say(l), LINE[l.key].count(l), money(l.cents), l.key === 'unfinished' ? 'ts-slip-red' : ''))
          .join('')}${row(total, '', money(sum(ls)), 'ts-slip-total')}</tbody>`
      : '';
  return `<table class="ts-slip-lines"><thead><tr><th>Description</th><th>Units</th><th>Amount</th></tr></thead>${group(
    'Payments',
    lines.filter(l => l.cents >= 0),
    'Total payments'
  )}${group(
    'Deductions',
    lines.filter(l => l.cents < 0),
    'Total deductions'
  )}</table>`;
}

// The stamp head office thumps on afterwards: the grade, or a dev night's refusal to give one.
const stamp = (grade: string, dev: boolean): string =>
  dev
    ? '<div class="ts-stamp is-void" role="img" aria-label="Dev night, not graded"><small>Dev night</small><b>Not graded</b></div>'
    : `<div class="ts-stamp" role="img" aria-label="Grade ${esc(grade)}"><small>Grade</small><b>${esc(grade)}</b></div>`;

// What the grade went by, under the net: the share of base pay docked, or for a night nobody finished, when it ended.
const docked = (cents: number, base: number, of: string) => [`Docked, ${Math.round((100 * cents) / Math.max(1, base))}% of ${of}`, money(-cents)] as const;
// The same for a night and for a run, as words and a figure, for the slip and the headset's card (three/vr/hud.ts).
export const nightGradedOn = (r: NightResult): readonly [string, string] =>
  r.outcome === 'dead' ? ['Not finished, graded on hours', clock(r.t)] : docked(dockedOf(r.lines), fullShift(r.crew), "a full shift's base pay");
export const runGradedOn = (run: RunResult): readonly [string, string] => docked(run.docked, run.base, 'base pay for the nights won');

// Net pay boxed, what the grade went by printed under it, and the grade stamped beside them.
function totals(net: number, [says, value]: readonly [string, string], grade: string, dev: boolean): string {
  return `<div class="ts-slip-foot">
    <div class="ts-slip-net"><span>Net pay</span><strong>${money(net)}</strong></div>
    <p class="ts-slip-basis"><span>${esc(says)}</span><span>${esc(value)}</span></p>
    ${stamp(grade, dev)}
  </div>`;
}

// The awards, typed under Remarks, one line each.
const remarks = (lines: string[]): string => (lines.length ? `<div class="ts-slip-remarks"><h3>Remarks</h3><ul>${lines.join('')}</ul></div>` : '');
const awardLines = (awards: readonly Award[]): string[] =>
  awards.map(a => {
    const [title, why] = AWARD[a.key](a);
    return `<li><b>${esc(a.name)}:</b> ${esc(title)}. ${esc(why)}</li>`;
  });
// Every award of a run, one line per guard: each award once, with how many times they got it.
function runAwards(awards: readonly Award[]): string {
  const by = Map.groupBy(awards, a => a.id);
  return remarks(
    [...by.values()].map(list => {
      const titles = Map.groupBy(list, a => AWARD[a.key](a)[0]);
      const said = [...titles].map(([title, got]) => (got.length > 1 ? `${title} ×${got.length}` : title)).join(', ');
      return `<li><b>${esc(list[0]?.name)}:</b> ${esc(said)}.</li>`;
    })
  );
}

// When a night ended, on the clock: 12 AM plus the hours it ran.
function clock(t: number): string {
  const m = Math.min(6 * 60, Math.floor((t / F.HOUR) * 60)),
    h = Math.floor(m / 60);
  return `${h === 0 ? 12 : h}:${String(m % 60).padStart(2, '0')} AM`;
}
const SMALL_PRINT = '<p class="ts-slip-small">This is not a contract of employment. Queries to head office in writing.</p>';
// The paper: a strip of tractor holes down each side, perforated top and bottom.
const paper = (label: string, body: string): string =>
  `<section class="ts-slip" aria-label="${esc(label)}"><div class="ts-slip-paper"><i class="ts-slip-feed" aria-hidden="true"></i><div class="ts-slip-body">${body}</div><i class="ts-slip-feed" aria-hidden="true"></i></div></section>`;

/* ---------- the night as a strip ---------- */

const W = 6 * F.HOUR, // one unit a second of a full night
  H = 100,
  TOP = 16, // room over the lines for the flattenings' letters
  LINES = 72; // the height 100% of power takes
const yOf = (pct: number) => TOP + LINES * (1 - pct / 100);

// Power and ceiling across the night, a tick under it for each fault and a red one for each burn, the power cuts
// shaded, and the initial of the mascot over each flattening. One sample every sixth of an hour. Printed in the
// slip's black and red.
export function nightGraph(r: NightResult): string {
  const { samples, marks } = r.counts;
  if (!samples.length && !marks.length) return '';
  const step = F.HOUR / 6, // a sample every sixth of an hour
    pts = (k: 0 | 1) => [`0,${yOf(100)}`, ...samples.map((s, i) => `${((i + 1) * step).toFixed(1)},${yOf(s[k]).toFixed(1)}`)].join(' ');
  const xOf = (t: number) => Math.min(W, t).toFixed(1);
  // The power cuts, from each 'out' to the 'on' after it, or the end.
  const cuts: string[] = [],
    cut = (from: number, to: number) => cuts.push(`<rect x="${xOf(from)}" y="${TOP}" width="${(to - from).toFixed(1)}" height="${LINES}" class="ts-g-out"/>`);
  let from: number | null = null;
  for (const m of marks) {
    if (m.k === 'out') from = m.t;
    if (m.k === 'on' && from !== null) {
      cut(from, m.t);
      from = null;
    }
  }
  if (from !== null) cut(from, r.t);
  const ticks = marks.map(m => {
    if (m.k === 'fault') return `<line x1="${xOf(m.t)}" x2="${xOf(m.t)}" y1="${H - 8}" y2="${H - 3}" class="ts-g-fault"/>`;
    if (m.k === 'burn') return `<line x1="${xOf(m.t)}" x2="${xOf(m.t)}" y1="${H - 9}" y2="${H - 1}" class="ts-g-burn"/>`;
    if (m.k === 'flat' && m.i !== undefined) return `<text x="${xOf(m.t)}" y="10" class="ts-g-flat">${esc(MASC[m.i].name.split(' ').pop()?.[0] ?? '?')}</text>`;
    return '';
  });
  const hours = [1, 2, 3, 4, 5].map(h => `<line x1="${h * F.HOUR}" x2="${h * F.HOUR}" y1="${TOP}" y2="${TOP + LINES}" class="ts-g-hour"/>`);
  const key = (k: string, label: string) => `<span><i class="is-${k}"></i>${label}</span>`;
  return `<figure class="ts-slip-graph">
    <h3>Power log</h3>
    <svg class="ts-graph" viewBox="0 0 ${W} ${H}" role="img" aria-label="Power and max power through the night, with faults, burns and flattenings">
      <rect x="0" y="${TOP}" width="${W}" height="${LINES}" class="ts-g-frame"/>
      ${hours.join('')}${cuts.join('')}
      <polyline points="${pts(1)}" class="ts-g-cap"/><polyline points="${pts(0)}" class="ts-g-power"/>
      ${ticks.join('')}
    </svg>
    <figcaption class="ts-slip-key">${key('power', 'Power')}${key('cap', 'Max power')}${key('fault', 'Faults')}${key('burn', 'Burns')}${key('out', 'Power out')}</figcaption>
  </figure>`;
}

/* ---------- the cards ---------- */

// A night's stub: on the 6 AM card, and docked on the Flattened card.
export function nightStub(r: NightResult): string {
  return paper(
    `Night ${r.night} pay stub`,
    `${slipHead('Payslip', [
      ['Pay period', `Night ${r.night} of ${FINAL_NIGHT}`],
      ['Hours', `12:00 to ${r.outcome === 'dead' ? clock(r.t) : '6:00 AM'}`],
      ['Crew', plural(r.crew, 'guard')],
      ['Paid in', 'Cash'],
    ])}
    ${lineTable(r.lines)}
    ${totals(r.net, nightGradedOn(r), r.grade, r.dev)}
    ${remarks(awardLines(r.awards))}
    ${nightGraph(r)}
    ${SMALL_PRINT}`
  );
}

// The run on the Shift over card: each attempt's net in order, the total, what the run was docked, and every award.
export function runStub(run: RunResult): string {
  const rows = run.nights.map(r =>
    row(
      `Night ${r.night}${r.outcome === 'dead' ? `, not completed${r.tries > 1 ? ` ×${r.tries}` : ''}` : ''}`,
      r.dev ? '–' : r.grade,
      money(r.net),
      r.outcome === 'dead' ? 'ts-slip-red' : ''
    )
  );
  const last = run.nights.at(-1),
    dev = run.nights.some(r => r.dev);
  return paper(
    "The run's pay",
    `${slipHead('Statement of earnings', [
      ['Contract', `${FINAL_NIGHT} nights`],
      ['Shifts worked', String(run.nights.length)],
      ['Crew', last ? plural(last.crew, 'guard') : '–'],
      ['Paid in', 'Cash'],
    ])}
    <table class="ts-slip-lines"><thead><tr><th>Shift</th><th>Grade</th><th>Net</th></tr></thead><tbody>${rows.join('')}${row('Total', '', money(run.net), 'ts-slip-total')}</tbody></table>
    ${totals(run.net, runGradedOn(run), run.grade, dev)}
    ${runAwards(run.awards)}
    ${last ? nightGraph(last) : ''}
    ${SMALL_PRINT}`
  );
}
