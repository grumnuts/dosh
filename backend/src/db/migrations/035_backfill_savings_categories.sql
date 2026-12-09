-- The setup wizard's Emergency account was created without its linked Savings category.
-- Backfill a linked category for any active savings account that lacks one (same as 024).
INSERT INTO budget_categories (group_id, name, budgeted_amount, period, linked_account_id, is_system, sort_order, created_at, updated_at)
SELECT
  (SELECT id FROM budget_groups WHERE is_savings = 1 LIMIT 1),
  a.name,
  0,
  'monthly',
  a.id,
  1,
  a.sort_order,
  datetime('now'),
  datetime('now')
FROM accounts a
WHERE a.type = 'savings'
  AND a.is_active = 1
  AND a.closed_at IS NULL
  AND EXISTS (SELECT 1 FROM budget_groups WHERE is_savings = 1)
  AND NOT EXISTS (
    SELECT 1 FROM budget_categories bc
    JOIN budget_groups bg ON bc.group_id = bg.id
    WHERE bc.linked_account_id = a.id AND bg.is_savings = 1
  );
