-- Private usage never lands in token_usage, which the public dashboard reads.
CREATE TABLE IF NOT EXISTS hustle_usage_grants (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  origin text NOT NULL,
  invite_hash text UNIQUE,
  invite_until timestamptz NOT NULL DEFAULT now() + interval '15 minutes',
  can_write boolean NOT NULL DEFAULT false,
  code_hash text UNIQUE,
  code_until timestamptz,
  challenge text,
  redirect_uri text,
  access_hash text UNIQUE,
  access_until timestamptz,
  refresh_hash text UNIQUE,
  browser_hash text UNIQUE,
  valid_until timestamptz,
  revoked_at timestamptz
);

CREATE TABLE IF NOT EXISTS hustle_spent_refresh (
  digest text PRIMARY KEY,
  grant_id uuid NOT NULL REFERENCES hustle_usage_grants(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS hustle_private_usage (
  owner_id uuid NOT NULL,
  day date NOT NULL,
  tool text NOT NULL CHECK (tool IN ('codex','antigravity')),
  source text NOT NULL CHECK (source IN ('account','local')),
  total_tokens bigint NOT NULL CHECK (total_tokens >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, day, tool)
);
