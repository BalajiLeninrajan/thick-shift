// Channel saves, in the app's D1 database (apps/discord/migrations). A Discord crew changes from day to day, so a run
// is saved for the channel it was played in, not for the people: at each 6 AM the room writes where the run got to,
// and the next Activity opened in that channel can carry on from there. A save lasts 30 days from its last write.
import type { RunSave } from '@thick-shift/sim';

const SAVE_MS = 30 * 24 * 3600_000;
export interface Saved {
  night: number;
  at: number;
  save: RunSave;
}

export async function readSave(db: D1Database, guild: string, channel: string, now = Date.now()): Promise<Saved | null> {
  const row = await db
    .prepare('SELECT night, run, at FROM saves WHERE guild = ? AND channel = ? AND at > ?')
    .bind(guild, channel, now - SAVE_MS)
    .first<{ night: number; run: string; at: number }>();
  return row && { night: row.night, at: row.at, save: JSON.parse(row.run) as RunSave };
}

// Writes the channel's save, and drops every save past its time while it is there.
export function writeSave(db: D1Database, guild: string, channel: string, { night, at, save }: Saved): Promise<unknown> {
  return db.batch([
    db
      .prepare(
        'INSERT INTO saves (guild, channel, night, run, at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (guild, channel) DO UPDATE SET night = ?3, run = ?4, at = ?5'
      )
      .bind(guild, channel, night, JSON.stringify(save), at),
    db.prepare('DELETE FROM saves WHERE at <= ?').bind(at - SAVE_MS),
  ]);
}

// A run that has ended leaves nothing to carry on.
export const dropSave = (db: D1Database, guild: string, channel: string): Promise<unknown> =>
  db.prepare('DELETE FROM saves WHERE guild = ? AND channel = ?').bind(guild, channel).run();
