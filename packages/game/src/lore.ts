// What is written on the paper in the booth. Head office's memos name only rules and events the game has.

import { NOTICE, PHOTOS } from '@thick-shift/sim/log';
import type { NightState } from '@thick-shift/sim/types';
import type { Readable } from './types';

// The page left in the logbook on the camera desk: the last thing Wes wrote, for the crew, and all the help the
// game gives.
const LOG_PAGE =
  "Shift 31. For whoever's next. Fix the breaker boxes when they spark. Keep the torch charged and in their faces. Shut the door when one comes for you, and open it once the banging stops, because the doors drink power. Don't wave back. I've lost the rest of this log somewhere in the building.";

// The memo head office faxes at the start of each night, from night 1. Nights past the last get the last.
const MEMOS = [
  'Welcome to the night team. Faults in the wiring will appear on your task list. Please fix them. The mascots are in storage and do not need supervision. If the whole team hides in the booth while a fault is burning, head office will ring the desk phone until someone sits down to answer it. The residents can hear it ring. Your predecessor is no longer with the company. Please do not use his mug.',
  'The booth doors are electric, and electricity is not free. Staff who keep them shut will be asked to account for it. Please do not crank the generator with all three shut. It overheats, the handle jams, and the bang carries. A new resident arrived this week. His name is Greg. Please do not stand in front of him. If he runs into the wall by a breaker box, the box will short. It buzzes first.',
  'Mini Biggs keyrings are company merchandise. Please stop throwing them. One left on the floor a while will squeak when the resident after you steps on it. Night staff are reminded that the ducts are not a break room.',
  'Lockers are for personal belongings. Staff found inside a locker will be marked as on break. The company does not provide medical cover for night staff. Please stay upright.',
  'Head office will inspect the costume rack in the morning. Please make sure everything is accounted for.',
] as const;
const memoFor = (night: number): string => MEMOS[Math.min(night, MEMOS.length) - 1] ?? MEMOS[0];

// The rest of Wes's log, by shift: the pages packages/sim/src/log.ts spreads round the building. And the death notice
// his mother put in the paper, which only says what an ordinary one would.
const PAGES: Record<number, string> = {
  [NOTICE]:
    "HALE, Wesley James (Wes), 30, of Westfield, on 19 November 2007. Son of Margaret. Brother of the late Amy. Wes was a strong swimmer and worked nights. Service at St Anne's, Friday 30 November, 11 AM. Family flowers only. Correspondence from his employer to the family's solicitor.",
  1: 'First night. The manager showed me the breaker boxes and was gone before midnight. The mascots are bigger than they look on the posters.',
  2: 'Biggs waved at the camera tonight. I waved back before I thought about it. Not doing that again.',
  3: 'The desk chair was warm when I got back from the generator. Nobody else is here. I checked every room.',
  4: 'Flan was against the far wall at midnight. At two she was outside the booth. I watched the cameras the whole time and never saw her move.',
  5: 'Someone was singing happy birthday in the Arcade. It stopped when I got there. Every machine was switched off.',
  6: 'I knocked on a duct grate to see if it was hollow. Something inside knocked back.',
  7: "It's Amy's birthday this week. I still buy her a card every year. I don't know who I think is going to read it.",
  8: "Reported the wiring to head office. Two of the breaker boxes are scorched black inside. They wrote back that it's within tolerance.",
  9: "I kept the torch on Biggs too long tonight. His face sagged like wet cardboard, and it hasn't gone back.",
  10: "Told the guys about this place. They could use the money, and it'd be like when we were kids. All of us together again.",
  11: 'Amy drowned at her fifth birthday party, at the Westfield pool. Mum asked me to keep an eye on her. I was ten, and I wanted to be in the deep end with the guys.',
  12: 'Counted the costume rack. Four bodies, four heads. Writing it down so I have something to check against.',
  13: "Paper party hats in the Storage Stage trunk. We all wore hats like these at Amy's party. I don't know who put them here.",
  14: "Mum shut Amy's room after the pool and never opened it again. Her presents stayed on the shelf, still wrapped. We weren't allowed in.",
  15: "Flan's seam split tonight. Whatever is inside her, it isn't stuffing, and it's wet.",
  16: 'Emailed head office to ask why the mascots keep changing. They sent back a form about my attitude.',
  17: "Our house burned down six years after the pool. The firemen got all of us out. Amy's room was the last one they reached, and everything of hers was in it.",
  18: 'Biggs waved for a long time tonight. I waved back. I know what I said.',
  19: "Someone drew a new line on the height chart backstage. It's very low, about as tall as Amy was.",
  20: "There are dents on the inside of the booth door, and my knuckles are bruised. I don't remember doing it.",
  21: "Found my hospital band from after the fire under the desk. Three weeks on a ward with smoke in my lungs. I don't know how it got here.",
  22: "Squish was up against the ceiling tonight. Her legs are gone. I don't think she needs them anymore.",
  23: "The new rhino came in a crate marked STOMPY. Someone crossed it out and wrote GREG. It's my handwriting.",
  24: "The doctor says I'm not well and I should stop working nights. I can't stop. The guys are counting on me.",
  25: "The power went out room by room tonight, and then the fire alarm went. That's the wrong way round. It was the wrong way round at the house too.",
  26: "Haven't been home in four days. I sleep in the booth now. It's easier than driving past where the house was.",
  27: "Counted the rack again. Five bodies, four heads. I've counted it six times.",
  28: "There's a coat on the costume rack with my name tag on it. I'm wearing my coat.",
  29: "Biggs doesn't wave anymore. I still wave at the camera every night. I don't know who I'm waving to.",
  30: "Head office rang the booth. They said I'm doing wonderfully and there's always room for one more on the rack. I said thank you.",
  32: "The Arcade box is sparking again. I've reported it eleven times. Head office says keep fixing it until the electrician comes Monday. Going down there now.",
};
// A page's first sentence, for the toast when someone picks it up. A polaroid has none.
export const firstLine = (id: number): string => (PAGES[id] ?? '').split('. ')[0] ?? '';
// What a paper is, and what the toasts and prompts call it.
export const kind = (id: number): string => (id >= PHOTOS ? 'polaroid' : id === NOTICE ? 'cutting' : 'page');
export const paperName = (id: number, article = 'a'): string => (id < NOTICE ? `shift ${id}` : `${article} ${kind(id)}`);

// The threads the board's red string follows, each a list of shifts in order: the waving, the costume rack, the
// wiring, and Wes's own life.
export const THREADS: readonly number[][] = [
  [2, 18, 29],
  [12, 27, 28, 30],
  [8, 32],
  [7, 11, 13, 14, 17, 21, 24],
];

// Each paper as the use prompt names it, and the heading and text the reading panel shows.
export const PAPERS: Record<Readable, { name: string; head: (S: NightState) => string; text: (S: NightState) => string }> = {
  log: { name: 'the logbook', head: () => 'Logbook, last page', text: () => LOG_PAGE },
  fax: { name: 'the fax', head: S => `Head office, night ${S.night}`, text: S => memoFor(S.night) },
  board: {
    name: 'the board',
    head: () => 'The board',
    text: S =>
      S.pinned
        .filter(id => PAGES[id])
        .toSorted((a, b) => a - b)
        .map(id => `${id === NOTICE ? 'Westfield Gazette, deaths' : `Shift ${id}`}. ${PAGES[id]}`)
        .join('\n\n') || 'Nothing to read on it yet.',
  },
};
