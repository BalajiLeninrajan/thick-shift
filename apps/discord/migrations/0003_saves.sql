-- One saved run per Discord channel, written at each 6 AM and read when the Activity next opens there (worker/saves.ts
-- in packages/game). guild is '' in a DM, so a DM's save is keyed by its channel alone. night: the night to start at.
-- run: the run's stubs, deaths and log pages so far (RunSave in packages/sim), as JSON. at: when it was written, in ms.
CREATE TABLE saves (
  guild TEXT NOT NULL,
  channel TEXT NOT NULL,
  night INTEGER NOT NULL,
  run TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (guild, channel)
) STRICT;
-- For the sweep of saves past their 30 days that each write does.
CREATE INDEX saves_at ON saves (at);
