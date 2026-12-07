// The pay stub on the cards between nights (ui.ts): a night's lines, net pay against par and the grade, one award
// per guard and the night drawn as a strip. And the run's total on the Shift over card. It reads the results the sim
// keeps in S.run (packages/sim/src/pay.ts); nothing here decides anything.

import { F } from '@thick-shift/sim';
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
  archivist: () => ['Archivist', 'Found a page of the shift log.'],
};

function awardList(awards: readonly Award[]): string {
  if (!awards.length) return '';
  return `<dl class="kv cn-m-0">${awards
    .map(a => {
      const [title, why] = AWARD[a.key](a);
      return `<dt>${esc(a.name)}</dt><dd><strong class="cn-text-text">${esc(title)}.</strong> ${esc(why)}</dd>`;
    })
    .join('')}</dl>`;
}

// Every award of a run, one row per guard: each award once, with how many times they got it.
function runAwards(awards: readonly Award[]): string {
  const by = Map.groupBy(awards, a => a.id);
  if (!by.size) return '';
  const rows = [...by.values()].map(list => {
    const titles = Map.groupBy(list, a => AWARD[a.key](a)[0]);
    const said = [...titles].map(([title, got]) => (got.length > 1 ? `${title} ×${got.length}` : title)).join(', ');
    return `<dt>${esc(list[0]?.name)}</dt><dd>${esc(said)}</dd>`;
  });
  return `<dl class="kv cn-m-0">${rows.join('')}</dl>`;
}

function lineTable(lines: readonly StubLine[]): string {
  const rows = lines.map(l => {
    const { say, count } = LINE[l.key],
      tone = l.key === 'unfinished' ? ' class="cn-text-red"' : '';
    return `<tr${tone}><td>${esc(say(l))}</td><td class="cn-tabular cn-nowrap">${esc(count(l))}</td><td class="cn-tabular cn-text-right cn-nowrap">${l.cents > 0 ? '+' : ''}${money(l.cents)}</td></tr>`;
  });
  return `<div class="table-scroll"><table class="data-table"><thead><tr><th>Line</th><th>Count</th><th class="cn-text-right">Amount</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

const crewOf = (n: number) => (n === 1 ? 'a guard alone' : `${n} guards`);

// Net and par under the lines, and the grade beside them.
function totals(net: number, par: number, grade: string, parSays: string, dev: boolean): string {
  const graded = dev
    ? '<span class="tag cn-tone-warning">Dev night, not graded</span>'
    : `<div class="stat is-lg cn-text-right"><span>Grade</span><strong>${esc(grade)}</strong></div>`;
  return `<div class="cn-between cn-cluster">
    <div><div class="stat is-inline"><span>Net pay</span><strong class="cn-tabular">${money(net)}</strong></div>
    <div class="stat is-inline"><span>${esc(parSays)}</span><strong class="cn-tabular">${money(par)}</strong></div></div>
    ${graded}</div>`;
}

/* ---------- the night as a strip ---------- */

const W = 6 * F.HOUR, // one unit a second of a full night
  H = 100,
  TOP = 16, // room over the lines for the flattenings' letters
  LINES = 72; // the height 100% of power takes
const yOf = (pct: number) => TOP + LINES * (1 - pct / 100);

// Power and ceiling across the night, a tick under it for each fault and a red one for each burn, the power cuts
// shaded, and the initial of the mascot over each flattening. One sample every sixth of an hour.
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
  return `<figure class="cn-m-0 cn-stack cn-gap-8">
    <svg class="ts-graph" viewBox="0 0 ${W} ${H}" role="img" aria-label="Power and max power through the night, with faults, burns and flattenings">
      ${hours.join('')}${cuts.join('')}
      <polyline points="${pts(1)}" class="ts-g-cap"/><polyline points="${pts(0)}" class="ts-g-power"/>
      ${ticks.join('')}
    </svg>
    <figcaption class="legend">
      <span class="legend-item" style="--series: var(--yellow)">Power</span>
      <span class="legend-item" style="--series: var(--maroon)">Max power</span>
      <span class="legend-item" style="--series: var(--peach)">Faults</span>
      <span class="legend-item" style="--series: var(--red)">Burns</span>
      <span class="legend-item" style="--series: var(--surface-2)">Power out</span>
    </figcaption>
  </figure>`;
}

/* ---------- the cards ---------- */

// A night's stub: on the 6 AM card, and docked on the Flattened card.
export function nightStub(r: NightResult): string {
  return `<section class="cn-stack cn-gap-12" aria-label="Night ${r.night} pay stub">
    <h2 class="cn-microlabel cn-m-0">Mascot Depot · Night ${r.night} timesheet</h2>
    ${lineTable(r.lines)}
    ${totals(r.net, r.par, r.grade, `Par for ${crewOf(r.crew)}, night ${r.night}`, r.dev)}
    ${awardList(r.awards)}
    ${nightGraph(r)}
  </section>`;
}

// The run on the Shift over card: each attempt's net in order, the total against the run's par, and every award.
export function runStub(run: RunResult): string {
  const rows = run.nights.map(
    r =>
      `<tr${r.outcome === 'dead' ? ' class="cn-text-red"' : ''}><td>Night ${r.night}${r.outcome === 'dead' ? `, not completed${r.tries > 1 ? ` ×${r.tries}` : ''}` : ''}</td><td class="cn-tabular">${esc(r.dev ? '–' : r.grade)}</td><td class="cn-tabular cn-text-right">${money(r.net)}</td></tr>`
  );
  const dev = run.nights.some(r => r.dev);
  return `<section class="cn-stack cn-gap-12" aria-label="The run's pay">
    <h2 class="cn-microlabel cn-m-0">Mascot Depot · ${FINAL_NIGHT} nights</h2>
    <div class="table-scroll"><table class="data-table"><thead><tr><th>Shift</th><th>Grade</th><th class="cn-text-right">Net</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
    ${totals(run.net, run.par, run.grade, `Par for ${plural(run.nights.length, 'shift')}`, dev)}
    ${runAwards(run.awards)}
    ${run.nights.at(-1) ? nightGraph(run.nights.at(-1) as NightResult) : ''}
  </section>`;
}
