CREATE TABLE shop_cart_items (
  account_id TEXT NOT NULL REFERENCES shop_accounts(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL,
  months INTEGER NOT NULL CHECK (months > 0),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  PRIMARY KEY (account_id, product_id, months)
);
