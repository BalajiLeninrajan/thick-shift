// The pay stub on the cards between nights (ui.ts): a night's lines, net pay against par and the grade, and one award
// per guard. It reads the results the sim keeps in S.run (packages/sim/src/pay.ts); nothing here decides anything.

import { MASC } from '@thick-shift/sim/config';
import type { Award, AwardKey, LineKey, NightResult, StubLine } from '@thick-shift/sim/stats';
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

/* ---------- the cards ---------- */

// A night's stub: on the 6 AM card, and docked on the Flattened card.
export function nightStub(r: NightResult): string {
  return `<section class="cn-stack cn-gap-12" aria-label="Night ${r.night} pay stub">
    <h2 class="cn-microlabel cn-m-0">Mascot Depot · Night ${r.night} timesheet</h2>
    ${lineTable(r.lines)}
    ${totals(r.net, r.par, r.grade, `Par for ${crewOf(r.crew)}, night ${r.night}`, r.dev)}
    ${awardList(r.awards)}
  </section>`;
}
