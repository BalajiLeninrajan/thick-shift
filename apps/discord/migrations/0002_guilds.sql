-- Each player's time and nights survived on each Discord server they played on, for that server's board on the
-- timecard. Only servers they played on: a player shows on no other server's board.
CREATE TABLE guild_players (
  guild TEXT NOT NULL,
  pid TEXT NOT NULL,
  shift INTEGER NOT NULL DEFAULT 0,
  survived INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild, pid)
) STRICT;
-- For Clear my record, which deletes a player's rows on every server.
CREATE INDEX guild_players_pid ON guild_players (pid);
