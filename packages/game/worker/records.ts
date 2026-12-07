// Signed-in players' records, in the app's D1 database (apps/discord/migrations). The room adds to them when a night
// starts or ends and when a guard leaves, a statement a guard each time, and never per tick. Only an app that signs
// players in binds DB; without it, or for a guard with no checked ticket, nothing is kept.
import { GRADES, type GuardCounts, gradeRank, type NightResult, perMascot, runResult } from '@thick-shift/sim';
import type { BoardRow, CardMessage, Timecard } from '../src/protocol';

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

// The same guard's time and survived nights on the server the room is in, for its board.
const GUILD_UPSERT = `INSERT INTO guild_players (guild, pid, shift, survived) VALUES (?1, ?2, ?3, ?4)
ON CONFLICT (guild, pid) DO UPDATE SET shift = shift + ?3, survived = survived + ?4`;

// guild: the Discord server the room is in, or '' for none (a DM).
export function addCredits(db: D1Database, guild: string, credits: Credit[]): Promise<unknown> {
  const upsert = db.prepare(UPSERT),
    upsertGuild = db.prepare(GUILD_UPSERT);
  return db.batch(
    credits.flatMap(({ pid, name, shift, lobby, night }) => {
      // A dev night counts only as time. A guard who left before the end played it but did not survive it, so the
      // crew's grade and run are not theirs.
      const played = night && !night.r.dev ? night : undefined,
        stayed = played?.g.end === 'left' ? undefined : played,
        run = stayed && !stayed.run.some(r => r.dev) ? runResult(stayed.run) : undefined,
        survived = stayed?.r.outcome === 'win' ? stayed.r.night : 0;
      const mine = upsert.bind(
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
      // Only time on shift puts a player on a server's board: one who only sat in its lobby has not played there.
      return guild && shift ? [mine, upsertGuild.bind(guild, pid, shift, survived ? 1 : 0)] : [mine];
    })
  );
}

const BOARD_SIZE = 10;
const board = (db: D1Database, guild: string): D1PreparedStatement =>
  db
    .prepare(
      'SELECT p.name, g.shift, g.survived, p.best_run AS bestRun FROM guild_players g JOIN players p USING (pid) WHERE g.guild = ? ORDER BY g.shift DESC LIMIT ?'
    )
    .bind(guild, BOARD_SIZE);
const cardOf = (me: Timecard | null, guild: string, rows: unknown[] | undefined): CardMessage => ({
  t: 'card',
  me,
  board: guild ? ((rows ?? []) as BoardRow[]) : null,
});

// A player's timecard and the top of their server's board, by time on shift there. guild '' has no board.
export async function readCard(db: D1Database, pid: string, guild: string): Promise<CardMessage> {
  const [me, top] = await db.batch([
    db
      .prepare(
        'SELECT shift, lobby, nights, survived, flat0, flat1, flat2, flat3, best_night AS bestNight, best_rank AS bestRank, runs, best_run AS bestRun FROM players WHERE pid = ?'
      )
      .bind(pid),
    board(db, guild),
  ]);
  const row = me?.results[0] as (Omit<Timecard, 'flats'> & Record<'flat0' | 'flat1' | 'flat2' | 'flat3', number>) | undefined;
  if (!row) return cardOf(null, guild, top?.results);
  const { flat0, flat1, flat2, flat3, ...rest } = row;
  return cardOf({ ...rest, flats: [flat0, flat1, flat2, flat3] }, guild, top?.results);
}

// Clear my record: every row the player has. Answers with the card they are left with.
export async function forget(db: D1Database, pid: string, guild: string): Promise<CardMessage> {
  const [, , top] = await db.batch([
    db.prepare('DELETE FROM players WHERE pid = ?').bind(pid),
    db.prepare('DELETE FROM guild_players WHERE pid = ?').bind(pid),
    board(db, guild),
  ]);
  return cardOf(null, guild, top?.results);
}
