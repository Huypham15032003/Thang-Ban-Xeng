CREATE TABLE shop_orders (
  id TEXT NOT NULL PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES shop_accounts(id),
  request_id TEXT NOT NULL,
  recipient TEXT NOT NULL,
  items TEXT NOT NULL,
  total INTEGER NOT NULL CHECK(total > 0),
  mode TEXT NOT NULL DEFAULT 'demo' CHECK(mode = 'demo'),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','paid','completed','cancelled')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(account_id,request_id)
);
--> statement-breakpoint
CREATE INDEX shop_orders_account_date ON shop_orders(account_id,created_at DESC,id DESC);
--> statement-breakpoint
CREATE INDEX shop_orders_date ON shop_orders(created_at DESC,id DESC);
