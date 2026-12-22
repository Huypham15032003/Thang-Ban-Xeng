ALTER TABLE shop_accounts ADD COLUMN password_hash TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX shop_password_email ON shop_accounts(site_user,email COLLATE NOCASE) WHERE password_hash IS NOT NULL;
--> statement-breakpoint
CREATE TABLE shop_password_attempts (
  site_user TEXT PRIMARY KEY NOT NULL,
  window_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);
