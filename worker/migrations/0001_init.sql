-- Settings the Worker keeps for itself (the VAPID key pair it makes on first use).
CREATE TABLE config (k TEXT PRIMARY KEY, v TEXT NOT NULL);

-- One row per device. areas: JSON object {"LSB": 1110600}, warning area -> the place the alert opens.
CREATE TABLE subs (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  areas TEXT NOT NULL,
  min_level INTEGER NOT NULL DEFAULT 1, -- 1 yellow and above, 2 orange and red, 3 red only
  lang TEXT NOT NULL DEFAULT 'pt',
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
);

-- Warnings already announced, so each one is pushed once (times in ms since the epoch).
CREATE TABLE sent (area TEXT NOT NULL, type TEXT NOT NULL, level INTEGER NOT NULL, start INTEGER NOT NULL, "end" INTEGER NOT NULL);
CREATE INDEX sent_area_type ON sent (area, type);

-- Pushes waiting to go out; each cron run sends a batch, to stay under the per-run request limit.
CREATE TABLE outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT NOT NULL,
  payload TEXT NOT NULL,
  topic TEXT,
  created INTEGER NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0
);
