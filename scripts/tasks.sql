-- Hustle's own task list and focus log. Idempotent.
-- `list` uses the panel's keys; `due` is 'YYYY-MM-DD' (all day) or 'YYYY-MM-DDTHH:MM:00Z'.
-- `reminder_id` / `synced` tie a task to Apple Reminders: `synced` is the last state seen
-- there, the common ancestor for the three-way merge in lib/tasks/reconcile.ts.
CREATE TABLE IF NOT EXISTS tasks (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  notes       TEXT NOT NULL DEFAULT '',
  list        TEXT NOT NULL CHECK (list IN ('work','study','hustle','life','inbox')),
  priority    INT  NOT NULL DEFAULT 0 CHECK (priority IN (0,1,3,5)),
  due         TEXT,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','completed','wont_do','deleted')),
  closed_at   TIMESTAMPTZ,
  reminder_id TEXT UNIQUE,
  synced      JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tasks_status_closed ON tasks(status, closed_at);

CREATE TABLE IF NOT EXISTS focus_sessions (
  id             TEXT PRIMARY KEY,
  task_id        TEXT,
  title          TEXT NOT NULL DEFAULT '',
  list           TEXT,
  started_at     TIMESTAMPTZ NOT NULL,
  ended_at       TIMESTAMPTZ NOT NULL,
  paused_seconds INT NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_focus_sessions_started ON focus_sessions(started_at);
