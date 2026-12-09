-- Composite indexes for the hot query paths (budget week, duplicates filter, account balances,
-- cover/sweep pair lookups). The dropped indexes are either prefixes of the new ones or, in the
-- case of idx_transactions_type (4 distinct values), steer the planner into scanning all history.
CREATE INDEX IF NOT EXISTS idx_transactions_cat_type_date ON transactions(category_id, type, date, amount);
CREATE INDEX IF NOT EXISTS idx_transactions_account_date ON transactions(account_id, date, amount);
CREATE INDEX IF NOT EXISTS idx_transactions_transfer_pair ON transactions(transfer_pair_id);
DROP INDEX IF EXISTS idx_transactions_type;
DROP INDEX IF EXISTS idx_transactions_account_id;
DROP INDEX IF EXISTS idx_transactions_category_id;
DROP INDEX IF EXISTS idx_transactions_cover;
