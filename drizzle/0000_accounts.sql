CREATE TABLE shop_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  site_user TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('google','site')),
  subject TEXT NOT NULL,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (provider, subject)
);
--> statement-breakpoint
CREATE TABLE shop_access (
  digest TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES shop_accounts(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX shop_access_expiry ON shop_access(expires_at);
--> statement-breakpoint
CREATE TABLE google_challenges (
  digest TEXT PRIMARY KEY NOT NULL,
  site_user TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX google_challenges_expiry ON google_challenges(expires_at);
