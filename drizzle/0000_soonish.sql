CREATE TABLE users (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE plans (
  code TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  title TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  when_text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX plans_owner_created_idx ON plans(owner_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE options (
  id TEXT PRIMARY KEY,
  plan_code TEXT NOT NULL,
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (plan_code) REFERENCES plans(code) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX options_plan_order_idx ON options(plan_code, sort_order);
--> statement-breakpoint
CREATE TABLE votes (
  id TEXT PRIMARY KEY,
  plan_code TEXT NOT NULL,
  option_id TEXT NOT NULL,
  voter_key TEXT NOT NULL,
  voter_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (plan_code) REFERENCES plans(code) ON DELETE CASCADE,
  FOREIGN KEY (option_id) REFERENCES options(id) ON DELETE CASCADE,
  UNIQUE (plan_code, voter_key)
);
--> statement-breakpoint
CREATE INDEX votes_option_idx ON votes(option_id);
