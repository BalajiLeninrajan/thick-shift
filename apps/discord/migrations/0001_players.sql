-- One row per signed-in Discord player, keyed by the player id from their ticket (packages/game/worker/ticket.ts),
-- never their Discord user id. The rooms add to it as nights end and guards leave (packages/game/worker/records.ts).
-- Seconds are real seconds. best_rank is a grade's place in GRADES (0 is S), and 6 means no graded night yet.
CREATE TABLE players (
  pid TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  shift INTEGER NOT NULL DEFAULT 0,
  lobby INTEGER NOT NULL DEFAULT 0,
  nights INTEGER NOT NULL DEFAULT 0,
  survived INTEGER NOT NULL DEFAULT 0,
  flat0 INTEGER NOT NULL DEFAULT 0,
  flat1 INTEGER NOT NULL DEFAULT 0,
  flat2 INTEGER NOT NULL DEFAULT 0,
  flat3 INTEGER NOT NULL DEFAULT 0,
  best_night INTEGER NOT NULL DEFAULT 0,
  best_rank INTEGER NOT NULL DEFAULT 6,
  runs INTEGER NOT NULL DEFAULT 0,
  best_run INTEGER
) STRICT;
