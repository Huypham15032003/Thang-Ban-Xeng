CREATE TABLE shop_products (
  product_id TEXT NOT NULL,
  months INTEGER NOT NULL CHECK(months>0),
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  price INTEGER NOT NULL CHECK(price>0),
  visible INTEGER NOT NULL CHECK(visible IN (0,1)),
  supplier_id TEXT,
  variant_id TEXT,
  supplier_title TEXT,
  variant_title TEXT,
  revision INTEGER NOT NULL,
  PRIMARY KEY(product_id,months),
  CHECK((supplier_id IS NULL)=(variant_id IS NULL))
);
--> statement-breakpoint
CREATE TABLE shop_stock_cache (
  supplier_id TEXT PRIMARY KEY NOT NULL,
  amounts TEXT NOT NULL,
  updated INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE shop_supplier_requests (
  id INTEGER PRIMARY KEY,
  requested INTEGER NOT NULL
);
