// Wes's papers held up to read: the logbook and the fax on the camera desk, and the corkboard with what the crew has
// pinned to it. Each kind of paper is drawn as the thing it is, a card as a card and a cutting as newsprint, in its own
// inks and type rather than the design system's (styles.css, .ts-p). lore.ts has the words; this only lays them out.

import { MASC } from '@thick-shift/sim/config';
import { PHOTOS } from '@thick-shift/sim/log';
import type { MascotIndex, NightState } from '@thick-shift/sim/types';
import { esc } from './dom';
import { BUDGET_MEMO, type Doc, docOf, LOG_PAGE, memoFor } from './lore';
import type { Readable } from './types';

// A text's sentences, each with its full stop.
const sentences = (text: string): string[] => text.split(/(?<=\.) /);
const para = (s: string, cls = ''): string => `<p${cls && ` class="${cls}"`}>${esc(s)}</p>`;
// Everything after the first sentence, as one paragraph.
const rest = (text: string): string => sentences(text).slice(1).join(' ');

// A shift log page: the shift as its heading, then the entry in Wes's hand.
function logPage(shift: number, text: string): string {
  return `<article class="ts-p ts-p-log"><h3>Shift ${shift}</h3>${para(text)}</article>`;
}

// What each kind of paper looks like. Each gets the paper, and its id for the shift number a log page shows.
const DRAW: Record<Doc['look'], (d: Doc, id: number) => string> = {
  log: (d, id) => logPage(id, d.text),
  notebook: d => `<article class="ts-p ts-p-notebook">${para(d.text)}</article>`,
  card: d => {
    const lines = sentences(d.text);
    return `<article class="ts-p ts-p-card">
      <div class="ts-p-card-front" aria-hidden="true">${BALLOONS}<b>Happy<br>Birthday</b></div>
      <div class="ts-p-card-in">${lines
        .slice(0, -1)
        .map(l => para(l))
        .join('')}${para(lines.at(-1) ?? '', 'ts-p-sign')}</div>
    </article>`;
  },
  letter: d => `<article class="ts-p ts-p-letter">
      <header><span class="ts-p-logo" aria-hidden="true">MD</span><span><b>Mascot Depot Ltd</b><small>Head Office</small></span></header>
      ${para(sentences(d.text)[0] ?? '', 'ts-p-re')}${para(rest(d.text))}
      <p class="ts-p-from">Head Office</p>
    </article>`,
  note: d => {
    const lines = sentences(d.text),
      sign = lines.at(-1) ?? '';
    return `<article class="ts-p ts-p-note">${para(lines.slice(0, -1).join(' '))}${para(sign, 'ts-p-sign')}</article>`;
  },
  form: d => `<article class="ts-p ts-p-form">
      <header><b>${esc(d.head)}</b><small>Mascot Depot Ltd · Personnel</small></header>
      <div class="ts-p-box">${para(d.text)}</div>
      <footer><span>Signed</span><i></i><span>Date</span><i></i></footer>
    </article>`,
  cutting: d => {
    const [paper, year] = (d.head ?? '').split(', ');
    return `<article class="ts-p ts-p-cutting">
      <div class="ts-p-mast"><span>${esc(paper)}</span><span>${esc(year)}</span></div>
      <h3>${esc((sentences(d.text)[0] ?? '').replace(/\.$/, ''))}</h3>${para(rest(d.text))}
    </article>`;
  },
  notice: d => {
    const [, name = '', after = d.text] = /^([^)]*\))(.*)$/.exec(d.text) ?? [];
    return `<article class="ts-p ts-p-cutting ts-p-notice"><div class="ts-p-mast"><span>${esc(d.head)}</span></div><p><b>${esc(name)}</b>${esc(after)}</p></article>`;
  },
  band: d =>
    `<article class="ts-p ts-p-band"><i class="ts-p-snap"></i><div>${sentences(d.text)
      .map(s => `<span>${esc(s.replace(/\.$/, ''))}</span>`)
      .join('')}<i class="ts-p-barcode"></i></div><i class="ts-p-holes"></i></article>`,
  doctor: d => `<article class="ts-p ts-p-doctor">
      <header><b>${esc(d.head)}</b><small>Med 3 · Doctor's statement</small></header>
      ${para(d.text, 'ts-p-hand')}
      <footer><span>Doctor's signature</span><i class="ts-p-scrawl"></i></footer>
    </article>`,
};

// Party balloons for the front of the card.
const BALLOONS = `<svg viewBox="0 0 120 110"><g stroke="#5a4a5e" stroke-width="1" fill="none"><path d="M30 52 C 34 70, 26 84, 44 104"/><path d="M62 44 C 58 64, 66 80, 50 104"/><path d="M92 56 C 88 74, 76 88, 56 104"/></g><ellipse cx="30" cy="32" rx="17" ry="21" fill="#f28fad"/><ellipse cx="62" cy="24" rx="17" ry="21" fill="#f6c453"/><ellipse cx="92" cy="36" rx="17" ry="21" fill="#7fc3e8"/><g fill="#fff" opacity=".55"><ellipse cx="24" cy="24" rx="4" ry="7"/><ellipse cx="56" cy="16" rx="4" ry="7"/><ellipse cx="86" cy="28" rx="4" ry="7"/></g></svg>`;

// One of Wes's papers, drawn as itself. A polaroid is its picture in a white frame.
export function paperHtml(id: number): string {
  const d = docOf(id);
  if (d) return DRAW[d.look](d, id);
  const k = MASC[(id - PHOTOS) as MascotIndex]?.k;
  return k ? `<figure class="ts-p ts-p-polaroid"><img src="photos/${k}.webp" alt=""></figure>` : '';
}

// The fax from head office: thermal paper with the machine's line across the top.
function fax(S: NightState): string {
  return `<article class="ts-p ts-p-fax">
    <div class="ts-p-faxline"><span>FROM: HEAD OFFICE</span><span>NIGHT ${S.night}</span><span>P.1/1</span></div>
    <h3>Memo</h3>
    <dl><dt>To</dt><dd>Night team</dd><dt>From</dt><dd>Head office</dd></dl>
    ${para(memoFor(S.night))}${S.budget ? para(BUDGET_MEMO) : ''}
  </article>`;
}

// The corkboard: everything pinned, in order, each tilted on its own pin.
function board(S: NightState): string {
  const ids = S.pinned.toSorted((a, b) => a - b);
  if (!ids.length) return '<div class="ts-board is-empty"><p>Nothing pinned up yet.</p></div>';
  return `<div class="ts-board">${ids.map(id => `<div class="ts-pin" style="--tilt:${((id * 37) % 11) - 5}deg">${paperHtml(id)}</div>`).join('')}</div>`;
}

// What the reading panel shows for each thing on the desk and the board.
export function readHtml(what: Readable, S: NightState): string {
  if (what === 'fax') return fax(S);
  if (what === 'board') return board(S);
  const [, shift = '31', text = LOG_PAGE] = /^Shift (\d+)\. (.*)$/s.exec(LOG_PAGE) ?? [];
  return logPage(Number(shift), text);
}
