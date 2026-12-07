// Signed-in players' records, in the app's D1 database (apps/discord/migrations). The room adds to them when a night
// starts or ends and when a guard leaves, a statement a guard each time, and never per tick. Only an app that signs
// players in binds DB; without it, or for a guard with no checked ticket, nothing is kept.
import { GRADES, type GuardCounts, gradeRank, type NightResult, perMascot, runResult } from '@thick-shift/sim';

// What one guard adds to their record. Seconds are real seconds, not the night's. night: the night that just ended,
// their counts in it and the whole run so far, for a guard who played it.
export interface Credit {
  pid: string;
  name: string;
  shift: number;
  lobby: number;
  night?: { r: NightResult; g: GuardCounts; run: readonly NightResult[] };
}

const UPSERT = `INSERT INTO players (pid, name, shift, lobby, nights, survived, flat0, flat1, flat2, flat3, best_night, best_rank, runs, best_run)
VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
ON CONFLICT (pid) DO UPDATE SET name = ?2, shift = shift + ?3, lobby = lobby + ?4, nights = nights + ?5, survived = survived + ?6,
  flat0 = flat0 + ?7, flat1 = flat1 + ?8, flat2 = flat2 + ?9, flat3 = flat3 + ?10, best_night = max(best_night, ?11),
  best_rank = min(best_rank, ?12), runs = runs + ?13, best_run = coalesce(max(best_run, ?14), best_run, ?14)`;

export function addCredits(db: D1Database, credits: Credit[]): Promise<unknown> {
  const upsert = db.prepare(UPSERT);
  return db.batch(
    credits.map(({ pid, name, shift, lobby, night }) => {
      // A dev night counts only as time. A guard who left before the end played it but did not survive it, so the
      // crew's grade and run are not theirs.
      const played = night && !night.r.dev ? night : undefined,
        stayed = played?.g.end === 'left' ? undefined : played,
        run = stayed && !stayed.run.some(r => r.dev) ? runResult(stayed.run) : undefined,
        survived = stayed?.r.outcome === 'win' ? stayed.r.night : 0;
      return upsert.bind(
        pid,
        name,
        shift,
        lobby,
        played ? 1 : 0,
        survived ? 1 : 0,
        ...(played?.g.flats ?? perMascot(() => 0)),
        survived,
        stayed ? gradeRank(stayed.r.grade) : GRADES.length,
        run ? 1 : 0,
        run?.net ?? null
      );
    })
  );
}
