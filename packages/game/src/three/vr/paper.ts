// A paper held up to read, in a headset. The page shows paper.ts's HTML over the canvas (hud.ts, .ts-f-paper), which
// an immersive session does not show, so this draws the same papers on a canvas: the logbook's page and the fax on the
// camera desk, and the corkboard with everything pinned to it. Each kind of paper is drawn as the thing it is, from
// the same words (lore.ts), in the same paper, inks and type as styles.css gives it, if not to the pixel.
//
// The sheet is held below the eye and turns after the head's yaw lazily, as the floating panel does (vr/hud.ts), but
// never with its pitch: the player looks down to read it, as at a page in the hands, and the panel's prompt and toasts
// stay clear above it. A paper longer than the sheet scrolls with the right stick's y, which nothing else uses (the
// stick's x turns). The canvas is drawn again only when what is on it changes; scrolling only moves the texture.

import { isNight } from '@thick-shift/sim/check';
import { MASC } from '@thick-shift/sim/config';
import { PHOTOS } from '@thick-shift/sim/log';
import type { MascotIndex, NightState, State } from '@thick-shift/sim/types';
import * as THREE from 'three';
import { BUDGET_MEMO, type Doc, docOf, LOG_PAGE, memoFor } from '../../lore';
import type { Me, Readable } from '../../types';
import type { VR } from '../vr';
import { canvas } from '../world/tex';

type Ctx = CanvasRenderingContext2D;

// The canvas: its width in pixels, and the most rows it can hold.
const PX = { w: 640, max: 8192 };
// The sheet: its width in metres (the board's wider, with two columns of papers), the most of it shown at once in
// metres tall, how far from the eye, how far below it (radians down from level), and how fast the stick scrolls it
// (canvas rows a second at a full push). Its top edge comes about 12 degrees under the eye, below the floating
// panel's prompt line (vr/hud.ts).
const SHEET = { width: 0.32, board: 0.44, tall: 0.32, at: 0.5, down: 0.52, scroll: 900 };
// After the floating panel's (vr/hud.ts): the sheet turns after the head once it is this far off, stops when nearly
// there, and closes the gap at this rate per second.
const FOLLOW = { start: 0.45, stop: 0.06, rate: 4 };
// Under the floating panel (vr/hud.ts: 300 up), so a prompt that comes down over the sheet is still read.
const ORDER = { sheet: 250, bar: 251 };
// A sheet a little off white, so a page held up in the dark is not a lamp.
const DIM = '#e2e2e2';

// The type styles.css gives each paper. Each kind of writing: its family and its weight.
const HAND = "'Caveat', 'Comic Sans MS', cursive",
  TYPE = "'Special Elite', 'Courier Prime', 'Courier New', monospace",
  PRINT = "'Courier Prime', 'Courier New', monospace",
  NEWS = "'Old Standard TT', Georgia, 'Times New Roman', serif",
  SANS = 'system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const font = (c: Ctx, size: number, family: string, weight = 400): void => {
  c.font = `${weight} ${size}px ${family}`;
};
// Asks for the paper fonts, which the page's stylesheet names but no element on the page may use yet. fn once they
// are in (or have failed), to draw again with them.
function loadFonts(fn: () => void): void {
  const want = [`500 30px ${HAND}`, `700 30px ${HAND}`, `400 20px ${TYPE}`, `700 20px ${PRINT}`, `400 20px ${NEWS}`, `700 20px ${NEWS}`];
  Promise.allSettled(want.map(f => document.fonts.load(f))).then(fn);
}

// A text's sentences, each with its full stop, as paper.ts splits them.
const sentences = (text: string): string[] => text.split(/(?<=\.) /);
// text broken into lines of at most maxW, in the font already set.
function lines(c: Ctx, text: string, maxW: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const w of text.split(' ')) {
    const longer = line ? `${line} ${w}` : w;
    if (line && c.measureText(longer).width > maxW) {
      out.push(line);
      line = w;
    } else line = longer;
  }
  if (line) out.push(line);
  return out;
}
// Lines written from (x, y) down, lh apart, each placed by its top. Returns the y under the last.
function write(c: Ctx, ls: readonly string[], x: number, y: number, lh: number, align: CanvasTextAlign = 'left'): number {
  c.textAlign = align;
  for (const l of ls) {
    c.fillText(l, x, y + lh * 0.72);
    y += lh;
  }
  c.textAlign = 'left';
  return y;
}
// Feint rules every lh from y0 to y1, as on a ruled leaf.
function rules(c: Ctx, x: number, y0: number, w: number, y1: number, lh: number, ink: string): void {
  c.fillStyle = ink;
  for (let y = y0 + lh - 1; y < y1; y += lh) c.fillRect(x, y, w, 1.5);
}
// Spaced-out capitals, as the stylesheet's letter-spacing and uppercase give them.
const caps = (text: string): string => text.toUpperCase().split('').join(' ');

// The polaroids' pictures, loaded as first wanted. fn once one is in, to draw again with it.
const photos = new Map<string, HTMLImageElement>();
function photo(k: string, fn: () => void): HTMLImageElement | null {
  let img = photos.get(k);
  if (!img) {
    img = new Image();
    img.src = `photos/${k}.webp`;
    img.addEventListener('load', fn, { once: true });
    photos.set(k, img);
  }
  return img.complete && img.naturalWidth ? img : null;
}

/* ---------- each kind of paper ---------- */
// Each draws one paper w wide with its top left at (x, y), at scale s (1 for one held up alone), and returns its
// height. Text is laid out first, so the paper under it is the right height.

type Draw = (c: Ctx, x: number, y: number, w: number, s: number) => number;

// A ruled leaf in Wes's hand: the shift log (a margin in red, the shift as its heading) or a notebook page (whiter,
// with the spiral's holes along the top).
function leaf(head: string | null, text: string, notebook: boolean): Draw {
  return (c, x, y, w, s) => {
    const lh = 40 * s,
      left = (notebook ? 30 : 64) * s,
      top = (notebook ? 48 : 34) * s;
    font(c, 34 * s, HAND, 500);
    const ls = lines(c, text, w - left - 26 * s),
      h = top + (head ? lh : 0) + ls.length * lh + 30 * s;
    c.fillStyle = notebook ? '#fbfaf4' : '#f1ead6';
    c.fillRect(x, y, w, h);
    rules(c, x, y + top - 6 * s, w, y + h - 10 * s, lh, notebook ? '#b9cde4' : '#9fb6cf');
    if (notebook) {
      c.fillStyle = '#1e1e24';
      for (let hx = x + 19 * s; hx < x + w; hx += 34 * s) {
        c.beginPath();
        c.arc(hx, y + 16 * s, 6 * s, 0, Math.PI * 2);
        c.fill();
      }
    } else {
      c.fillStyle = '#d9534f';
      c.fillRect(x + 48 * s, y, 1.5 * s, h);
      c.fillRect(x + 53 * s, y, 1.5 * s, h);
    }
    let ty = y + top - 6 * s;
    if (head) {
      c.fillStyle = '#8a2e2a';
      font(c, 36 * s, HAND, 700);
      ty = write(c, [head], x + left, ty, lh);
    }
    c.fillStyle = notebook ? '#23304d' : '#1f2a4a';
    font(c, 34 * s, HAND, 500);
    write(c, ls, x + left, ty, lh);
    return h;
  };
}

const card =
  (d: Doc): Draw =>
  (c, x, y, w, s) => {
    const said = sentences(d.text),
      front = w * 0.44,
      inX = x + front + 24 * s,
      inW = w - front - 48 * s,
      lh = 38 * s;
    font(c, 34 * s, HAND, 500);
    const body = said.slice(0, -1).flatMap(l => lines(c, l, inW)),
      sign = lines(c, said.at(-1) ?? '', inW),
      h = Math.max(260 * s, 60 * s + (body.length + sign.length) * lh + 14 * s);
    // The shop card's front: pink, spotted, with balloons and the greeting.
    const g = c.createLinearGradient(x, y, x + front, y + h);
    g.addColorStop(0, '#f7c6d4');
    g.addColorStop(1, '#f0a6be');
    c.fillStyle = g;
    c.fillRect(x, y, front, h);
    c.fillStyle = '#ffffff55';
    for (let sy = y + 7 * s; sy < y + h; sy += 18 * s) for (let sx = x + 7 * s; sx < x + front; sx += 18 * s) c.fillRect(sx, sy, 2 * s, 2 * s);
    const bx = x + front / 2,
      by = y + h * 0.3;
    for (const [dx, dy, col] of [
      [-34, 6, '#f28fad'],
      [0, -6, '#f6c453'],
      [34, 10, '#7fc3e8'],
    ] as const) {
      c.strokeStyle = '#5a4a5e';
      c.lineWidth = 1.5 * s;
      c.beginPath();
      c.moveTo(bx + dx * s, by + (dy + 26) * s);
      c.quadraticCurveTo(bx + dx * 0.6 * s, by + 70 * s, bx, by + 96 * s);
      c.stroke();
      c.fillStyle = col;
      c.beginPath();
      c.ellipse(bx + dx * s, by + dy * s, 20 * s, 25 * s, 0, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = '#fff';
    c.strokeStyle = '#c2456e';
    c.lineWidth = 3 * s;
    font(c, 40 * s, HAND, 700);
    c.textAlign = 'center';
    for (const [i, word] of ['Happy', 'Birthday'].entries()) {
      c.strokeText(word, bx, y + h * 0.72 + i * 38 * s);
      c.fillText(word, bx, y + h * 0.72 + i * 38 * s);
    }
    c.textAlign = 'left';
    // The inside, in his hand.
    c.fillStyle = '#fffdf7';
    c.fillRect(x + front, y, w - front, h);
    c.fillStyle = '#1d2b5c';
    font(c, 34 * s, HAND, 500);
    const ty = write(c, body, inX, y + 30 * s, lh);
    write(c, sign, x + w - 24 * s, ty + 14 * s, lh, 'right');
    return h;
  };

const letter =
  (d: Doc): Draw =>
  (c, x, y, w, s) => {
    const pad = 32 * s,
      tw = w - pad * 2,
      lh = 34 * s;
    font(c, 22 * s, TYPE, 700);
    const re = lines(c, sentences(d.text)[0] ?? '', tw);
    font(c, 22 * s, TYPE);
    const body = lines(c, sentences(d.text).slice(1).join(' '), tw),
      h = pad + 56 * s + 20 * s + re.length * lh + 16 * s + body.length * lh + 16 * s + lh + pad;
    c.fillStyle = '#fbfbf8';
    c.fillRect(x, y, w, h);
    // The letterhead.
    c.fillStyle = '#b8202e';
    c.beginPath();
    c.arc(x + pad + 24 * s, y + pad + 24 * s, 24 * s, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#fff';
    font(c, 18 * s, SANS, 800);
    c.textAlign = 'center';
    c.fillText('MD', x + pad + 24 * s, y + pad + 30 * s);
    c.textAlign = 'left';
    c.fillStyle = '#b8202e';
    font(c, 21 * s, SANS, 800);
    c.fillText('MASCOT DEPOT LTD', x + pad + 60 * s, y + pad + 20 * s);
    c.fillStyle = '#6b6b6b';
    font(c, 15 * s, SANS, 500);
    c.fillText(caps('Head Office'), x + pad + 60 * s, y + pad + 42 * s);
    c.fillStyle = '#b8202e';
    c.fillRect(x + pad, y + pad + 56 * s, tw, 3 * s);
    // Re:, underlined, then the letter and who it is from.
    let ty = y + pad + 76 * s;
    c.fillStyle = '#222';
    font(c, 22 * s, TYPE, 700);
    for (const l of re) {
      c.fillText(l, x + pad, ty + lh * 0.72);
      c.fillRect(x + pad, ty + lh * 0.8, c.measureText(l).width, 1.5 * s);
      ty += lh;
    }
    font(c, 22 * s, TYPE);
    ty = write(c, body, x + pad, ty + 16 * s, lh);
    write(c, ['Head Office'], x + pad, ty + 16 * s, lh);
    return h;
  };

const note =
  (d: Doc): Draw =>
  (c, x, y, w, s) => {
    const said = sentences(d.text),
      nw = Math.min(w, 460 * s),
      nx = x + (w - nw) / 2,
      pad = 30 * s,
      lh = 40 * s;
    font(c, 34 * s, HAND, 500);
    const body = lines(c, said.slice(0, -1).join(' '), nw - pad * 2),
      sign = lines(c, said.at(-1) ?? '', nw - pad * 2),
      h = pad + (body.length + sign.length) * lh + pad;
    // Torn off a pad along the bottom.
    c.fillStyle = '#fff8d8';
    c.beginPath();
    c.moveTo(nx, y);
    c.lineTo(nx + nw, y);
    for (let i = 10; i >= 0; i--) c.lineTo(nx + (nw * i) / 10, y + h - (i % 2 ? 4 : 12) * s);
    c.closePath();
    c.fill();
    c.save();
    c.clip();
    rules(c, nx, y + pad - 8 * s, nw, y + h, lh, '#e4d89f');
    c.restore();
    c.fillStyle = '#262626';
    const ty = write(c, body, nx + pad, y + pad - 8 * s, lh);
    write(c, sign, nx + nw - pad, ty, lh, 'right');
    return h;
  };

// A printed form or a doctor's pad: a heading over a rule, the words, and lines to sign on.
const form =
  (d: Doc, doctor: boolean): Draw =>
  (c, x, y, w, s) => {
    const pad = 30 * s,
      tw = w - pad * 2,
      ink = doctor ? '#2f7a5a' : '#2b2b2b',
      lh = doctor ? 38 * s : 34 * s,
      head = d.head ?? '';
    if (doctor) font(c, 34 * s, HAND, 500);
    else font(c, 22 * s, TYPE);
    const body = lines(c, d.text, tw - (doctor ? 0 : 32 * s)),
      h = pad + 64 * s + 16 * s + body.length * lh + (doctor ? 0 : 28 * s) + 24 * s + 40 * s + pad;
    c.fillStyle = doctor ? '#f5f8f2' : '#fdfdfb';
    c.fillRect(x, y, w, h);
    c.fillStyle = doctor ? ink : '#222';
    if (doctor) font(c, 23 * s, NEWS, 700);
    else font(c, 21 * s, SANS, 800);
    c.fillText(doctor ? head : head.toUpperCase(), x + pad, y + pad + 22 * s);
    c.fillStyle = doctor ? '#5b6b62' : '#666';
    font(c, 14 * s, SANS, 500);
    c.fillText(caps(doctor ? "Med 3 · Doctor's statement" : 'Mascot Depot Ltd · Personnel'), x + pad, y + pad + 48 * s);
    c.fillStyle = ink;
    c.fillRect(x + pad, y + pad + 62 * s, tw, (doctor ? 3 : 2) * s);
    if (!doctor) c.fillRect(x + pad, y + pad + 67 * s, tw, 2 * s);
    let ty = y + pad + 80 * s;
    if (doctor) {
      c.fillStyle = '#1f3fa0';
      font(c, 34 * s, HAND, 500);
      ty = write(c, body, x + pad, ty, lh);
    } else {
      // The typed words in a ruled box.
      const bh = body.length * lh + 28 * s;
      c.strokeStyle = '#2b2b2b';
      c.lineWidth = 1.5 * s;
      c.strokeRect(x + pad, ty, tw, bh);
      c.fillStyle = '#222';
      font(c, 22 * s, TYPE);
      write(c, body, x + pad + 16 * s, ty + 14 * s, lh);
      ty += bh;
    }
    // Where it would be signed.
    ty += 24 * s + 30 * s;
    c.fillStyle = doctor ? '#5b6b62' : '#555';
    font(c, 14 * s, SANS, 600);
    const labels = doctor ? ["Doctor's signature"] : ['Signed', 'Date'];
    let lx = x + pad;
    for (const [i, l] of labels.entries()) {
      const t = caps(l);
      c.fillText(t, lx, ty);
      lx += c.measureText(t).width + 10 * s;
      const line = doctor ? x + w - pad - lx : i ? x + w - pad - lx : tw * 0.45;
      c.fillRect(lx, ty, line, 1.5 * s);
      if (doctor) {
        // The doctor's scrawl over the line.
        c.strokeStyle = '#1f3fa0';
        c.lineWidth = 2 * s;
        c.beginPath();
        for (let k = 0; k <= 14; k++) c.lineTo(lx + 10 * s + k * 12 * s, ty - 8 * s - Math.sin(k * 1.9) * 8 * s);
        c.stroke();
      }
      lx += line + 14 * s;
    }
    return h;
  };

// Newsprint: a cutting with its masthead and headline, or the death notice under its paper's name.
const cutting =
  (d: Doc, notice: boolean): Draw =>
  (c, x, y, w, s) => {
    const nw = notice ? Math.min(w, 470 * s) : w,
      nx = x + (w - nw) / 2,
      pad = 26 * s,
      tw = nw - pad * 2,
      lh = 31 * s,
      said = sentences(d.text);
    let headline: string[] = [],
      name = '',
      after = d.text;
    if (notice) [, name = '', after = d.text] = /^([^)]*\))(.*)$/.exec(d.text) ?? [];
    else {
      font(c, 36 * s, NEWS, 700);
      headline = lines(c, (said[0] ?? '').replace(/\.$/, ''), tw);
      after = said.slice(1).join(' ');
    }
    font(c, 21 * s, NEWS);
    // The death notice starts with the name in bold, run into the rest.
    const body = lines(c, notice ? `${name}${after}` : after, tw),
      h = pad + 36 * s + headline.length * 38 * s + 10 * s + body.length * lh + pad;
    c.fillStyle = notice ? '#ece6d4' : '#e9e2cf';
    // Cut out with scissors: never quite straight.
    c.beginPath();
    c.moveTo(nx + 4 * s, y + 3 * s);
    c.lineTo(nx + nw * 0.4, y);
    c.lineTo(nx + nw, y + 4 * s);
    c.lineTo(nx + nw - 3 * s, y + h * 0.6);
    c.lineTo(nx + nw, y + h);
    c.lineTo(nx + nw * 0.55, y + h - 4 * s);
    c.lineTo(nx, y + h);
    c.lineTo(nx + 3 * s, y + h * 0.4);
    c.closePath();
    c.fill();
    c.fillStyle = '#1f1d1a';
    font(c, 15 * s, NEWS, 700);
    if (notice) {
      c.fillRect(nx + pad, y + pad - 4 * s, tw, 1.5 * s);
      c.fillRect(nx + pad, y + pad, tw, 1.5 * s);
      c.textAlign = 'center';
      c.fillText(caps(d.head ?? ''), nx + nw / 2, y + pad + 20 * s);
      c.textAlign = 'left';
      c.fillRect(nx + pad, y + pad + 28 * s, tw, 1.5 * s);
      c.fillRect(nx + pad, y + pad + 32 * s, tw, 1.5 * s);
    } else {
      const [paper = '', year = ''] = (d.head ?? '').split(', ');
      c.fillText(caps(paper), nx + pad, y + pad + 16 * s);
      c.textAlign = 'right';
      c.fillText(caps(year), nx + nw - pad, y + pad + 16 * s);
      c.textAlign = 'left';
      c.fillRect(nx + pad, y + pad + 24 * s, tw, 1.5 * s);
      font(c, 36 * s, NEWS, 700);
      write(c, headline, nx + pad, y + pad + 34 * s, 38 * s);
    }
    let ty = y + pad + 36 * s + headline.length * 38 * s + 10 * s;
    font(c, 21 * s, NEWS);
    for (const [i, l] of body.entries()) {
      // The name, at the head of the notice's first line, in bold.
      if (notice && i === 0 && name && l.startsWith(name)) {
        font(c, 21 * s, NEWS, 700);
        c.fillText(name, nx + pad, ty + lh * 0.72);
        const nameW = c.measureText(name).width;
        font(c, 21 * s, NEWS);
        c.fillText(l.slice(name.length), nx + pad + nameW, ty + lh * 0.72);
      } else c.fillText(l, nx + pad, ty + lh * 0.72);
      ty += lh;
    }
    return h;
  };

// The hospital band: a strip of white plastic with a snap at one end and the label printed on it.
const band =
  (d: Doc): Draw =>
  (c, x, y, w, s) => {
    const h = 130 * s,
      said = sentences(d.text).map(l => l.replace(/\.$/, ''));
    const g = c.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.55, '#e6eef2');
    g.addColorStop(1, '#d2dde3');
    c.fillStyle = g;
    c.beginPath();
    c.roundRect(x, y, w, h, h / 2);
    c.fill();
    c.fillStyle = '#b9c8d0';
    c.beginPath();
    c.arc(x + 40 * s, y + h / 2, 15 * s, 0, Math.PI * 2);
    c.fill();
    for (let k = 0; k < 4; k++) {
      c.beginPath();
      c.arc(x + w - 80 * s + k * 16 * s, y + h / 2, 4 * s, 0, Math.PI * 2);
      c.fill();
    }
    // The label.
    const lx = x + 70 * s,
      lw = w - 170 * s;
    c.fillStyle = '#fff';
    c.fillRect(lx, y + 14 * s, lw, h - 28 * s);
    c.strokeStyle = '#c6d3da';
    c.lineWidth = 1.5 * s;
    c.strokeRect(lx, y + 14 * s, lw, h - 28 * s);
    c.fillStyle = '#1c1c1c';
    font(c, 21 * s, PRINT, 700);
    c.fillText(said[0] ?? '', lx + 12 * s, y + 42 * s, lw - 24 * s);
    font(c, 18 * s, PRINT, 700);
    c.fillText(said.slice(1).join('   '), lx + 12 * s, y + 68 * s, lw - 24 * s);
    // The barcode.
    for (let bx = lx + 12 * s, k = 0; bx < lx + lw - 12 * s; k++) {
      const bw = (k % 3 === 0 ? 3 : 1.5) * s;
      c.fillRect(bx, y + 80 * s, bw, 18 * s);
      bx += bw + ((k * 7) % 4) * s + 2 * s;
    }
    return h;
  };

// A polaroid: its picture in a white frame, thicker under it.
function polaroid(id: number, again: () => void): Draw {
  return (c, x, y, w, s) => {
    const pw = Math.min(w, 420 * s),
      px = x + (w - pw) / 2,
      side = 12 * s,
      inner = pw - side * 2,
      h = side + inner + 44 * s;
    c.fillStyle = '#f6f4ef';
    c.fillRect(px, y, pw, h);
    const k = MASC[(id - PHOTOS) as MascotIndex]?.k,
      img = k ? photo(k, again) : null;
    c.fillStyle = '#1b1a18';
    c.fillRect(px + side, y + side, inner, inner);
    if (img) {
      // Cropped to a square from the middle, as object-fit: cover does.
      const m = Math.min(img.naturalWidth, img.naturalHeight);
      c.drawImage(img, (img.naturalWidth - m) / 2, (img.naturalHeight - m) / 2, m, m, px + side, y + side, inner, inner);
    }
    return h;
  };
}

// One of Wes's papers, by id, as paper.ts's paperHtml draws it.
function paperOf(id: number, again: () => void): Draw {
  const d = docOf(id);
  if (!d) return polaroid(id, again);
  switch (d.look) {
    case 'log':
      return leaf(`Shift ${id}`, d.text, false);
    case 'notebook':
      return leaf(null, d.text, true);
    case 'card':
      return card(d);
    case 'letter':
      return letter(d);
    case 'note':
      return note(d);
    case 'form':
      return form(d, false);
    case 'doctor':
      return form(d, true);
    case 'cutting':
      return cutting(d, false);
    case 'notice':
      return cutting(d, true);
    case 'band':
      return band(d);
  }
}

// The fax from head office: thermal paper, the machine's line across the top, the memo typed and a little faded.
function fax(S: NightState): Draw {
  return (c, x, y, w, s) => {
    const pad = 30 * s,
      tw = w - pad * 2,
      lh = 34 * s;
    font(c, 22 * s, TYPE);
    const memo = lines(c, memoFor(S.night), tw),
      budget = S.budget ? lines(c, BUDGET_MEMO, tw) : [],
      h = 20 * s + 30 * s + 56 * s + 2 * lh + 20 * s + (memo.length + budget.length) * lh + (budget.length ? lh : 0) + pad;
    const g = c.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0, '#dfdfd9');
    g.addColorStop(0.12, '#f1f1ec');
    g.addColorStop(0.88, '#f4f4ef');
    g.addColorStop(1, '#dcdcd6');
    c.fillStyle = g;
    c.fillRect(x, y, w, h);
    c.globalAlpha = 0.88;
    c.fillStyle = '#2b2b2e';
    font(c, 16 * s, PRINT);
    const line = ['FROM: HEAD OFFICE', `NIGHT ${S.night}`, 'P.1/1'];
    for (const [i, t] of line.entries()) {
      c.textAlign = i === 0 ? 'left' : i === 1 ? 'center' : 'right';
      c.fillText(t, i === 0 ? x + pad : i === 1 ? x + w / 2 : x + w - pad, y + 30 * s);
    }
    c.textAlign = 'left';
    for (let dx = 0; dx < tw; dx += 8 * s) c.fillRect(x + pad + dx, y + 42 * s, 4 * s, 1.5 * s);
    font(c, 30 * s, TYPE);
    c.fillText(caps('Memo').split(' ').join('  '), x + pad, y + 84 * s);
    let ty = y + 100 * s;
    for (const [dt, dd] of [
      ['TO:', 'Night team'],
      ['FROM:', 'Head office'],
    ]) {
      font(c, 22 * s, TYPE, 700);
      c.fillText(dt ?? '', x + pad, ty + lh * 0.72);
      font(c, 22 * s, TYPE);
      c.fillText(dd ?? '', x + pad + 110 * s, ty + lh * 0.72);
      ty += lh;
    }
    c.fillRect(x + pad, ty + 6 * s, tw, 1.5 * s);
    font(c, 22 * s, TYPE);
    ty = write(c, memo, x + pad, ty + 20 * s, lh);
    if (budget.length) write(c, budget, x + pad, ty + lh, lh);
    c.globalAlpha = 1;
    return h;
  };
}

// The corkboard: everything pinned, in order, two columns of papers each on its own pin at its own tilt, in a frame.
// It is the same rundown board as the page's.
function board(S: NightState, again: () => void): Draw {
  return (c, x, y, w) => {
    const ids = S.pinned.toSorted((a, b) => a - b),
      frame = 18,
      gap = 26,
      col = (w - frame * 2 - gap * 3) / 2,
      s = 0.62;
    // Each paper on a canvas of its own first, for its height and so its shadow follows its edge and not its writing.
    // Then into whichever column is shorter.
    const tops: [number, number] = [y + frame + 40, y + frame + 40];
    const placed: { own: Ctx; h: number; at: number; x: number; deg: number }[] = [];
    for (const id of ids) {
      const i = tops[0] <= tops[1] ? 0 : 1,
        own = canvas(Math.ceil(col), 1600);
      own.textBaseline = 'alphabetic';
      const h = Math.ceil(paperOf(id, again)(own, 0, 0, col, s)),
        at = tops[i];
      // Grime, darker toward its edges, on the paper alone.
      const grime = own.createRadialGradient(col / 2, h * 0.45, Math.min(col, h) * 0.25, col / 2, h * 0.45, Math.max(col, h) * 0.6);
      grime.addColorStop(0, 'rgba(60, 40, 15, 0)');
      grime.addColorStop(1, 'rgba(60, 40, 15, 0.3)');
      own.globalCompositeOperation = 'source-atop';
      own.fillStyle = grime;
      own.fillRect(0, 0, col, h);
      own.globalCompositeOperation = 'source-over';
      placed.push({ own, h, at, x: x + frame + gap + i * (col + gap), deg: ((id * 37) % 11) - 5 });
      tops[i] = at + h + 40;
    }
    const h = ids.length ? Math.max(...tops) - y + frame : 200;
    // Years past new, as styles.css has it (.ts-board): dried-out dark cork with damp blooms and a dark edge, holes
    // from pins long gone, a torn corner of an old notice and a strip of dead tape, in a scuffed frame.
    c.fillStyle = '#2b1c11';
    c.fillRect(x, y, w, h);
    for (const [at, col] of [
      [0.19, '#33221a'],
      [0.52, '#2f1f14'],
      [0.72, '#33231a'],
    ] as const) {
      c.fillStyle = col;
      c.fillRect(x + w * at, y, w * 0.12, frame);
      c.fillRect(x + w * (1 - at), y + h - frame, w * 0.1, frame);
    }
    const cx = x + frame,
      cy = y + frame,
      cw = w - frame * 2,
      ch = h - frame * 2;
    c.save();
    c.beginPath();
    c.rect(cx, cy, cw, ch);
    c.clip();
    c.fillStyle = '#533722';
    c.fillRect(cx, cy, cw, ch);
    // The grain: light and dark flecks.
    for (let fy = cy; fy < cy + ch; fy += 7)
      for (let fx = cx + ((fy / 7) % 2) * 3.5; fx < cx + cw; fx += 7) {
        const n = (fx * 13 + fy * 7) % 5;
        c.fillStyle = n < 2 ? 'rgba(20, 12, 5, 0.45)' : n === 2 ? 'rgba(140, 97, 56, 0.35)' : 'rgba(0, 0, 0, 0)';
        c.fillRect(fx, fy, 1.8, 1.8);
      }
    // The damp: blooms with a tide mark round them, where they are a column's height apart all down a long board.
    for (let k = 0; k * 700 < ch; k++)
      for (const [bx, by, rx, ry] of [
        [0.18, 0.22, 0.26, 0.18],
        [0.78, 0.58, 0.34, 0.22],
        [0.35, 0.85, 0.22, 0.26],
      ] as const) {
        const ex = cx + cw * bx,
          ey = cy + k * 700 + 700 * by,
          r = Math.max(rx, ry) * cw,
          g = c.createRadialGradient(ex, ey, 0, ex, ey, r);
        g.addColorStop(0, 'rgba(28, 16, 8, 0.45)');
        g.addColorStop(0.7, 'rgba(28, 16, 8, 0.2)');
        g.addColorStop(0.8, 'rgba(30, 18, 8, 0.3)');
        g.addColorStop(0.92, 'rgba(28, 16, 8, 0)');
        c.save();
        c.translate(ex, ey);
        c.scale(1, ry / rx);
        c.translate(-ex, -ey);
        c.fillStyle = g;
        c.fillRect(ex - r, ey - r, r * 2, r * 2);
        c.restore();
      }
    // Old pin holes.
    c.fillStyle = 'rgba(14, 8, 3, 0.8)';
    for (let k = 0; k < (cw * ch) / 9000; k++) {
      c.beginPath();
      c.arc(cx + ((k * 173 + 11) % cw), cy + ((k * 131 + 17) % ch), 1.4 + (k % 3) * 0.3, 0, Math.PI * 2);
      c.fill();
    }
    // A corner of an old notice, torn off round its pin, and a strip of tape gone brittle.
    c.save();
    c.translate(cx + cw * 0.86, cy + 60);
    c.rotate(0.24);
    c.fillStyle = '#968a6d';
    c.beginPath();
    for (const [px, py] of [
      [0, 0],
      [1, 0],
      [0.92, 0.22],
      [0.97, 0.41],
      [0.84, 0.58],
      [0.88, 0.77],
      [0.7, 0.9],
      [0.52, 0.84],
      [0.36, 1],
      [0.18, 0.88],
      [0, 0.96],
    ] as const)
      c.lineTo(px * 70, py * 52);
    c.fill();
    c.fillStyle = '#140b05';
    c.beginPath();
    c.arc(21, 16, 3, 0, Math.PI * 2);
    c.fill();
    c.restore();
    c.save();
    c.translate(cx + 40, cy + ch - Math.min(160, ch * 0.14));
    c.rotate(-0.38);
    c.fillStyle = 'rgba(200, 170, 100, 0.45)';
    c.fillRect(0, 0, 94, 22);
    c.restore();
    // Darker toward the edges.
    const edge = c.createRadialGradient(cx + cw / 2, cy + ch * 0.45, Math.min(cw, ch) * 0.3, cx + cw / 2, cy + ch * 0.45, Math.max(cw, ch) * 0.75);
    edge.addColorStop(0, 'rgba(10, 6, 2, 0)');
    edge.addColorStop(1, 'rgba(10, 6, 2, 0.55)');
    c.fillStyle = edge;
    c.fillRect(cx, cy, cw, ch);
    c.restore();
    if (!ids.length) {
      c.fillStyle = '#d9cfb4';
      font(c, 38, HAND, 500);
      c.textAlign = 'center';
      c.fillText('Nothing pinned up yet.', x + w / 2, y + h / 2 + 12);
      c.textAlign = 'left';
      return h;
    }
    for (const p of placed) {
      // At its own tilt, about its middle.
      c.save();
      c.translate(p.x + col / 2, p.at + p.h / 2);
      c.rotate((p.deg * Math.PI) / 180);
      c.shadowColor = 'rgba(0, 0, 0, 0.6)';
      c.shadowBlur = 10;
      c.shadowOffsetY = 5;
      // Gone yellow and grubby.
      c.filter = 'sepia(0.35) saturate(0.8) brightness(0.82)';
      c.drawImage(p.own.canvas, 0, 0, col, p.h, -col / 2, -p.h / 2, col, p.h);
      c.filter = 'none';
      c.restore();
      // Its pin.
      const g = c.createRadialGradient(p.x + col / 2 - 3, p.at - 4, 1, p.x + col / 2, p.at, 11);
      g.addColorStop(0, '#ff8a7a');
      g.addColorStop(0.6, '#b3261e');
      g.addColorStop(1, '#6e140e');
      c.fillStyle = g;
      c.beginPath();
      c.arc(p.x + col / 2, p.at, 11, 0, Math.PI * 2);
      c.fill();
    }
    return h;
  };
}

// What the sheet shows for each thing on the desk and the board, as paper.ts's readHtml.
function readDraw(what: Readable, S: NightState, again: () => void): Draw {
  if (what === 'fax') return fax(S);
  if (what === 'board') return board(S, again);
  const [, shift = '31', text = LOG_PAGE] = /^Shift (\d+)\. (.*)$/s.exec(LOG_PAGE) ?? [];
  return leaf(`Shift ${shift}`, text, false);
}

export function createVRPaper(scene: THREE.Scene, vr: VR) {
  // Everything is drawn onto a tall canvas first, then the rows in use are copied to the one the texture shows, which
  // is no taller than it needs to be (rounded up, so a little change in length does not make a new texture).
  const draft = canvas(PX.w, PX.max);
  let shown = canvas(PX.w, 256),
    tex = new THREE.CanvasTexture(shown.canvas);
  const material = new THREE.MeshBasicMaterial({ color: DIM, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false });
  const setTex = (): void => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    material.map = tex;
    material.needsUpdate = true;
  };
  setTex();
  const anchor = new THREE.Group(),
    sheet = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material),
    bar = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ color: '#cdd6f4', transparent: true, opacity: 0.7, depthTest: false, depthWrite: false, fog: false, toneMapped: false })
    );
  anchor.name = 'paper held up';
  anchor.rotation.order = 'YXZ'; // turned by yaw, then tipped back to face the eye: never rolled
  anchor.userData.headset = true; // not for a security camera's picture (cams.ts)
  anchor.visible = false;
  sheet.renderOrder = ORDER.sheet;
  bar.renderOrder = ORDER.bar;
  anchor.add(sheet, bar);
  scene.add(anchor);

  let key = '',
    gen = 0, // bumped as a font or a photo comes in, so the sheet is drawn again with it
    height = 0, // canvas rows the paper takes
    scroll = 0,
    yawF = 0,
    following = false,
    on = false;
  const again = (): void => {
    gen++;
  };
  loadFonts(again);

  function draw(what: Readable, S: NightState): void {
    const c = draft;
    c.clearRect(0, 0, PX.w, PX.max);
    c.textBaseline = 'alphabetic';
    const d = readDraw(what, S, again),
      inset = what === 'board' ? 0 : 14;
    height = Math.min(PX.max, Math.ceil(d(c, inset, inset, PX.w - inset * 2, 1) + inset * 2));
    const rows = Math.min(PX.max, Math.ceil(height / 256) * 256);
    if (shown.canvas.height !== rows) {
      shown = canvas(PX.w, rows);
      tex.dispose();
      tex = new THREE.CanvasTexture(shown.canvas);
      setTex();
    }
    shown.clearRect(0, 0, PX.w, rows);
    shown.drawImage(c.canvas, 0, 0, PX.w, rows, 0, 0, PX.w, rows);
    tex.needsUpdate = true;
  }

  return {
    // Every frame. scared: the catch has the camera.
    update(S: State, me: Me, dt: number, scared: boolean): void {
      const reading = vr.active && isNight(S) && S.phase === 'play' && !scared && !me.flat && me.read ? me.read : null;
      if (!reading || !isNight(S)) {
        anchor.visible = on = false;
        return;
      }
      const k = `${reading}|${S.night}|${+S.budget}|${reading === 'board' ? S.pinned.join(',') : ''}|${gen}`;
      if (k !== key) {
        // A new paper starts at its top; the same one drawn again (a page pinned, a font in) keeps its place.
        if (key.split('|')[0] !== reading) scroll = 0;
        key = k;
        draw(reading, S);
      }
      if (!on) {
        // Held up just now: straight ahead, from its top.
        on = true;
        scroll = 0;
        yawF = vr.head.yaw;
        following = false;
      }
      const width = reading === 'board' ? SHEET.board : SHEET.width,
        m = width / PX.w, // metres a canvas pixel
        rows = shown.canvas.height,
        view = Math.min(height, Math.round(SHEET.tall / m)),
        [, ry] = vr.stick('right');
      scroll = THREE.MathUtils.clamp(scroll + ry * SHEET.scroll * dt, 0, height - view);
      tex.repeat.set(1, view / rows);
      tex.offset.set(0, 1 - (scroll + view) / rows);
      sheet.scale.set(width, view * m, 1);
      // A bar down the right edge while there is more than the sheet shows: how long, and where.
      bar.visible = height > view;
      if (bar.visible) {
        const len = (view / height) * view * m;
        bar.scale.set(0.004, len, 1);
        bar.position.set(width / 2 + 0.008, (view * m) / 2 - (scroll / height) * view * m - len / 2, 0);
      }
      // After the head's yaw, lazily, as the floating panel goes.
      const h = vr.head,
        off = Math.atan2(Math.sin(h.yaw - yawF), Math.cos(h.yaw - yawF));
      if (Math.abs(off) > FOLLOW.start) following = true;
      else if (Math.abs(off) < FOLLOW.stop) following = false;
      if (following) yawF += off * Math.min(1, dt * FOLLOW.rate);
      const out = Math.cos(SHEET.down) * SHEET.at;
      anchor.position.set(h.x + Math.sin(yawF) * out, h.y - Math.sin(SHEET.down) * SHEET.at, h.z + Math.cos(yawF) * out);
      anchor.rotation.set(-SHEET.down, yawF + Math.PI, 0);
      anchor.visible = true;
    },
  };
}
export type VRPaper = ReturnType<typeof createVRPaper>;
