// What is written on the paper in the booth. Head office's memos name only rules and events the game has.

import { BUDGET } from '@thick-shift/sim';
import { NOTICE, PHOTOS } from '@thick-shift/sim/log';
import type { Readable } from './types';

// The page left in the logbook on the camera desk: the last thing Wes wrote, for the crew, and all the help the
// game gives.
export const LOG_PAGE =
  "Shift 31. For whoever's next. Fix the breaker boxes when they spark. Keep the torch charged and in their faces. Shut the door when one comes for you, and open it once the banging stops, because the doors drink power. Don't wave back. I've lost the rest of this log somewhere in the building.";

// The memo head office faxes at the start of each night, from night 1. Nights past the last get the last.
const MEMOS = [
  'Welcome to the night team. The mascots are in storage and do not need supervising. Your predecessor is no longer with the company. He did not hand in his final timesheet, and this has been noted on his file. Please do not use his mug.',
  'Electricity is not free. Time spent with the booth doors shut will come out of your pay. Greg has not done his health and safety induction. Please keep out of his way, and keep the breaker boxes out of it too.',
  'Mini Biggs keyrings are company merchandise. Thrown ones will be charged to the thrower. Head office has received reports of sparking. An electrician is booked for Monday. Until then, please spark less.',
  'The company does not pay for time spent flat. Please lie down on your own time. Staff found inside a locker will be marked as on break.',
  'Head office will inspect the costume rack in the morning. There should be four bodies and four heads. Any extras are company property.',
] as const;
export const memoFor = (night: number): string => MEMOS[Math.min(night, MEMOS.length) - 1] ?? MEMOS[0];
// The line under the memo on a night head office has cut the lights, after an S (budget in the sim's encounters.ts).
export const BUDGET_MEMO = `Congratulations on last night's results. To save costs, the lights will run at ${Math.round(BUDGET.lights * 100)}% tonight.`;

// The rest of Wes's papers, by id: the pages packages/sim/src/log.ts spreads round the building. Only what happened at
// work is in the shift log, as Shift n. What is his own is in what he would have written it on: his notebook, a card,
// a note, and the letters, the cutting and the band he kept. And the death notice his mother put in the paper, which
// only says what an ordinary one would. noun: what toasts and prompts call it. look: what it is drawn as, in the
// building (three/world/desk.ts) and held up to read (paper.ts). head: a heading that look prints, where it has one.
export type Look = 'log' | 'notebook' | 'card' | 'letter' | 'note' | 'form' | 'cutting' | 'notice' | 'band' | 'doctor';
export interface Doc {
  noun: string;
  look: Look;
  head?: string;
  text: string;
}
const log = (text: string): Doc => ({ noun: 'log page', look: 'log', text });
const notebook = (text: string): Doc => ({ noun: 'notebook page', look: 'notebook', text });
const PAGES: Record<number, Doc> = {
  [NOTICE]: {
    noun: 'cutting',
    look: 'notice',
    head: 'Deaths',
    text: "HALE, Wesley James (Wes), 30, of Westfield, on 19 November 2007. Son of Margaret. Brother of the late Amy. Wes was a strong swimmer and worked nights. Service at St Anne's, Friday 30 November, 11 AM. Family flowers only. Correspondence from his employer to the family's solicitor.",
  },
  1: log('First night. The manager showed me the breaker boxes and was gone before midnight. The mascots are bigger than they look on the posters.'),
  2: log('Biggs waved at the camera tonight. I waved back before I thought about it. Not doing that again.'),
  3: log('The desk chair was warm when I got back from the generator. Nobody else is here. I checked every room.'),
  4: log('Flan was against the far wall at midnight. At two she was outside the booth. I watched the cameras the whole time and never saw her move.'),
  5: log('Someone was singing happy birthday in the Arcade. It stopped when I got there. Every machine was switched off.'),
  6: log('I knocked on a duct grate to see if it was hollow. Something inside knocked back.'),
  7: { noun: 'birthday card', look: 'card', text: "To Amy. You'd have been twenty-five today. Love from Wes x" },
  8: {
    noun: 'letter',
    look: 'letter',
    text: 'Re: breaker boxes. Thank you for your report. Some scorching is within tolerance. Please do not open the boxes again, as this voids the warranty.',
  },
  9: log("I kept the torch on Biggs too long tonight. His face sagged like wet cardboard, and it hasn't gone back."),
  10: {
    noun: 'note',
    look: 'note',
    text: "They need more night staff at my work, lads. It's cash, and we'd all be on together, like when we were kids. Say yes. Wes",
  },
  11: notebook(
    'Kept thinking about Amy tonight, after the singing in the Arcade. We sang happy birthday to her at the Westfield pool, the day she turned five. Mum asked me to keep an eye on her. I was ten, and I wanted to be in the deep end with the guys. Nobody saw her go under.'
  ),
  12: log('Counted the costume rack. Four bodies, four heads. Writing it down so I have something to check against.'),
  13: notebook("Paper party hats in the Storage Stage trunk. We all wore hats like these at Amy's party. I don't know who put them here."),
  14: notebook("Mum shut Amy's room after the pool and never opened it again. Her presents stayed on the shelf, still wrapped. We weren't allowed in."),
  15: log("Flan's seam split tonight. Whatever is inside her, it isn't stuffing, and it's wet."),
  16: {
    noun: 'form',
    look: 'form',
    head: 'Staff conduct form',
    text: 'Wes Hale has asked head office why the mascots keep changing. The mascots do not change. Further questions of this kind will be treated as an attitude problem. Please sign and return.',
  },
  17: {
    noun: 'cutting',
    look: 'cutting',
    head: 'Westfield Gazette, 1993',
    text: "Family escapes house fire. Firefighters brought a Westfield family out of their burning home on Tuesday night. A child's bedroom at the back of the house was destroyed. The family's son, 16, was taken to hospital with smoke inhalation.",
  },
  18: log('Biggs waved for a long time tonight. I waved back. I know what I said.'),
  19: notebook("Someone drew a new line on the height chart backstage. It's very low, about as tall as Amy was."),
  20: log("There are dents on the inside of the booth door, and my knuckles are bruised. I don't remember doing it."),
  21: { noun: 'hospital band', look: 'band', text: 'HALE, WESLEY JAMES. Born 03.03.77. Ward 6. Admitted 14.09.93.' },
  22: log("Squish was up against the ceiling tonight. His legs are gone. I don't think he needs them anymore."),
  23: log("The new rhino came in a crate marked STOMPY. Someone crossed it out and wrote GREG. It's my handwriting."),
  24: {
    noun: 'sick note',
    look: 'doctor',
    head: 'Westfield Medical Practice',
    text: 'Mr Hale is not fit for night work for the next four weeks. He is not sleeping, and I am worried about him. Please review in a fortnight.',
  },
  25: notebook(
    "The power went out room by room tonight, and then the fire alarm went. That's the wrong way round. It was the wrong way round at the house too."
  ),
  26: notebook("Haven't been home in four days. I sleep in the booth now. It's easier than driving past where the house was."),
  27: log("Counted the rack again. Five bodies, four heads. I've counted it six times."),
  28: log("There's a coat on the costume rack with my name tag on it. I'm wearing my coat."),
  29: log("Biggs doesn't wave anymore. I still wave at the camera every night. I don't know who I'm waving to."),
  30: log("Head office rang the booth. They said I'm doing wonderfully and there's always room for one more on the rack. I said thank you."),
  32: log(
    "The Arcade box is sparking again. I've reported it eleven times. Head office says keep fixing it until the electrician comes Monday. Going down there now."
  ),
};
// A paper's first sentence, for the toast when someone picks it up. A polaroid has none.
export const firstLine = (id: number): string => (PAGES[id]?.text ?? '').split('. ')[0] ?? '';
// What a paper is, and what the toasts and prompts call it.
export const kind = (id: number): string => (id >= PHOTOS ? 'polaroid' : (PAGES[id]?.noun ?? 'page'));
export const paperName = (id: number, article = 'a'): string => `${article} ${kind(id)}`;
// A paper by id, or undefined for a polaroid.
export const docOf = (id: number): Doc | undefined => PAGES[id];
// What a paper is drawn as in the building and on the corkboard.
export const lookOf = (id: number): Look | 'polaroid' => (id >= PHOTOS ? 'polaroid' : (PAGES[id]?.look ?? 'log'));

// The threads the board's red string follows, each a list of papers in order: the waving, the costume rack, the
// wiring, and Wes's own life.
export const THREADS: readonly number[][] = [
  [2, 18, 29],
  [12, 27, 28, 30],
  [8, 32],
  [7, 11, 13, 14, 17, 21, 24],
];

// What the use prompt calls each thing on the desk and the board. paper.ts draws them.
export const PAPERS: Record<Readable, { name: string }> = {
  log: { name: 'the logbook' },
  fax: { name: 'the fax' },
  board: { name: 'the board' },
};
