// What is written on the paper in the booth. Head office's memos name only rules and events the game has.

import type { Readable } from './types';

// The page left in the logbook on the camera desk: the last thing Wes wrote, for the crew, and all the help the
// game gives.
const LOG_PAGE =
  "Shift 31. For whoever's next. Fix the breaker boxes when they spark. Keep the torch charged and in their faces. Shut the door when one comes for you, and open it once the banging stops, because the doors drink power. Don't wave back. I've lost the rest of this log somewhere in the building.";

// The memo head office faxes at the start of each night, from night 1. Nights past the last get the last.
const MEMOS = [
  'Welcome to the night team. Faults in the wiring will appear on your task list. Please fix them. The mascots are in storage and do not need supervision. Your predecessor is no longer with the company. Please do not use his mug.',
  'The booth doors are electric, and electricity is not free. Staff who keep them shut will be asked to account for it. A new resident arrived this week. His name is Greg. Please do not stand in front of him.',
  'Mini Biggs keyrings are company merchandise. Please stop throwing them. Night staff are reminded that the ducts are not a break room.',
  'Lockers are for personal belongings. Staff found inside a locker will be marked as on break. The company does not provide medical cover for night staff. Please stay upright.',
  'Head office will inspect the costume rack in the morning. Please make sure everything is accounted for.',
] as const;
const memoFor = (night: number): string => MEMOS[Math.min(night, MEMOS.length) - 1] ?? MEMOS[0];

// Each paper as the use prompt names it, and the heading and text the reading panel shows on a night.
export const PAPERS: Record<Readable, { name: string; head: (night: number) => string; text: (night: number) => string }> = {
  log: { name: 'the logbook', head: () => 'Logbook, last page', text: () => LOG_PAGE },
  fax: { name: 'the fax', head: night => `Head office, night ${night}`, text: memoFor },
};
