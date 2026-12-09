import { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { getDb } from '../db/client'
import { authenticate } from '../middleware/auth'

const yearSchema = z.object({ year: z.string().regex(/^\d{4}$/) })

// Half-open date range for a year, so filters can use the date index (strftime('%Y', date) can't)
const yearRange = (year: string): [string, string] => [`${year}-01-01`, `${Number(year) + 1}-01-01`]

export async function reportRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/reports/years — distinct years with transaction data
  app.get('/api/reports/years', { preHandler: authenticate }, async (_req, reply) => {
    const db = getDb()
    const rows = db
      .prepare(
        `SELECT DISTINCT strftime('%Y', date) AS year FROM transactions ORDER BY year DESC`,
      )
      .all() as Array<{ year: string }>
    return reply.send(rows.map((r) => r.year))
  })

  // GET /api/reports/budget-start — first month (YYYY-MM) where budgeting was in full swing:
  // spending landed in at least half as many categories as the busiest month. This skips
  // sparse early months such as a few transactions entered retrospectively.
  app.get('/api/reports/budget-start', { preHandler: authenticate }, async (_req, reply) => {
    const db = getDb()
    const row = db
      .prepare(
        `WITH categorised AS (
           SELECT t.date, t.category_id FROM transactions t
           WHERE t.type = 'transaction' AND t.category_id IS NOT NULL
           UNION ALL
           SELECT t.date, ts.category_id FROM transaction_splits ts
           JOIN transactions t ON t.id = ts.transaction_id
           WHERE t.type = 'transaction' AND ts.category_id IS NOT NULL
         ),
         monthly AS (
           SELECT strftime('%Y-%m', c.date) AS month, COUNT(DISTINCT c.category_id) AS categories
           FROM categorised c
           JOIN budget_categories bc ON bc.id = c.category_id
           JOIN budget_groups bg ON bg.id = bc.group_id
           WHERE bg.is_income = 0
           GROUP BY month
         )
         SELECT month FROM monthly
         WHERE categories * 2 >= (SELECT MAX(categories) FROM monthly)
         ORDER BY month LIMIT 1`,
      )
      .get() as { month: string } | undefined
    return reply.send({ month: row?.month ?? null })
  })

  // GET /api/reports/spending?year=YYYY — category spending totals by month
  app.get('/api/reports/spending', { preHandler: authenticate }, async (request, reply) => {
    const query = yearSchema.safeParse(request.query)
    if (!query.success) return reply.code(400).send({ error: 'Invalid year' })
    const { year } = query.data
    const db = getDb()

    // Spending from split transactions + direct transactions (UNION)
    const rows = db
      .prepare(
        `SELECT bc.name AS category, bg.name AS group_name,
                bc.id AS category_id, bg.sort_order AS group_sort, bc.sort_order AS cat_sort,
                strftime('%m', combined.date) AS month,
                -SUM(combined.amount) AS total_cents
         FROM (
           SELECT ts.amount, ts.category_id, t.date
           FROM transaction_splits ts
           JOIN transactions t ON t.id = ts.transaction_id
           WHERE t.type NOT IN ('transfer','cover','sweep')
             AND t.date >= ? AND t.date < ?
             AND ts.category_id IS NOT NULL
           UNION ALL
           SELECT t.amount, t.category_id, t.date
           FROM transactions t
           WHERE t.type NOT IN ('transfer','cover','sweep')
             AND t.date >= ? AND t.date < ?
             AND t.category_id IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM transaction_splits ts2 WHERE ts2.transaction_id = t.id)
         ) AS combined
         JOIN budget_categories bc ON bc.id = combined.category_id
         JOIN budget_groups bg ON bg.id = bc.group_id
         WHERE bg.is_income = 0
         GROUP BY combined.category_id, month
         HAVING SUM(-combined.amount) > 0
         ORDER BY bc.name COLLATE NOCASE, month`,
      )
      .all(...yearRange(year), ...yearRange(year)) as Array<{
      category: string
      group_name: string
      category_id: number
      group_sort: number
      cat_sort: number
      month: string
      total_cents: number
    }>

    return reply.send(rows)
  })

  // GET /api/reports/income?year=YYYY — income category totals by month
  app.get('/api/reports/income', { preHandler: authenticate }, async (request, reply) => {
    const query = yearSchema.safeParse(request.query)
    if (!query.success) return reply.code(400).send({ error: 'Invalid year' })
    const { year } = query.data
    const db = getDb()

    const rows = db
      .prepare(
        `SELECT bc.name AS category, bg.name AS group_name,
                bc.id AS category_id, bg.sort_order AS group_sort, bc.sort_order AS cat_sort,
                strftime('%m', combined.date) AS month,
                SUM(combined.amount) AS total_cents
         FROM (
           SELECT ts.amount, ts.category_id, t.date
           FROM transaction_splits ts
           JOIN transactions t ON t.id = ts.transaction_id
           WHERE t.type NOT IN ('transfer','cover','sweep')
             AND t.date >= ? AND t.date < ?
             AND ts.category_id IS NOT NULL
           UNION ALL
           SELECT t.amount, t.category_id, t.date
           FROM transactions t
           WHERE t.type NOT IN ('transfer','cover','sweep')
             AND t.date >= ? AND t.date < ?
             AND t.category_id IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM transaction_splits ts2 WHERE ts2.transaction_id = t.id)
         ) AS combined
         JOIN budget_categories bc ON bc.id = combined.category_id
         JOIN budget_groups bg ON bg.id = bc.group_id
         WHERE bg.is_income = 1
         GROUP BY combined.category_id, month
         HAVING SUM(combined.amount) > 0
         ORDER BY bc.name COLLATE NOCASE, month`,
      )
      .all(...yearRange(year), ...yearRange(year)) as Array<{
      category: string
      group_name: string
      category_id: number
      group_sort: number
      cat_sort: number
      month: string
      total_cents: number
    }>

    return reply.send(rows)
  })

  // GET /api/reports/overspend?year=YYYY — overspend per category, period-aware
  app.get('/api/reports/overspend', { preHandler: authenticate }, async (request, reply) => {
    const query = yearSchema.safeParse(request.query)
    if (!query.success) return reply.code(400).send({ error: 'Invalid year' })
    const { year } = query.data
    const db = getDb()

    // Normalize period strings to canonical forms
    function normalizePeriod(p: string): 'weekly' | 'fortnightly' | 'monthly' | 'quarterly' | 'annual' {
      if (p === 'annually' || p === 'annual') return 'annual'
      if (p === 'quarterly') return 'quarterly'
      if (p === 'monthly') return 'monthly'
      if (p === 'fortnightly') return 'fortnightly'
      return 'weekly'
    }

    // Get all expense categories
    const categories = db
      .prepare(
        `SELECT bc.id, bc.name AS category, bg.name AS group_name,
                bg.sort_order AS group_sort, bc.sort_order AS cat_sort
         FROM budget_categories bc
         JOIN budget_groups bg ON bg.id = bc.group_id
         WHERE bc.is_active = 1 AND bc.is_unlisted = 0 AND bg.is_income = 0`,
      )
      .all() as Array<{ id: number; category: string; group_name: string; group_sort: number; cat_sort: number }>

    // Fetch week_start_day setting (0 = Sunday, 1 = Monday)
    const settingsRow = db.prepare(`SELECT value FROM settings WHERE key = 'week_start_day'`).get() as { value: string } | undefined
    const weekStartDay = settingsRow?.value === '1' ? '1' : '0'

    // Spending per category per week (for weekly/fortnightly categories)
    // Week start computed from date using the configured week_start_day
    const weeklySpendingRows = db
      .prepare(
        `SELECT combined.category_id,
                CASE WHEN ? = '1'
                  THEN date(combined.date, '-' || ((CAST(strftime('%w', combined.date) AS INTEGER) + 6) % 7) || ' days')
                  ELSE date(combined.date, '-' || CAST(strftime('%w', combined.date) AS INTEGER) || ' days')
                END AS week_start,
                -SUM(combined.amount) AS spent_cents
         FROM (
           SELECT ts.amount, ts.category_id, t.date
           FROM transaction_splits ts
           JOIN transactions t ON t.id = ts.transaction_id
           WHERE t.type NOT IN ('transfer','cover','sweep')
             AND t.date >= ? AND t.date < ?
             AND ts.category_id IS NOT NULL
           UNION ALL
           SELECT t.amount, t.category_id, t.date
           FROM transactions t
           WHERE t.type NOT IN ('transfer','cover','sweep')
             AND t.date >= ? AND t.date < ?
             AND t.category_id IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM transaction_splits ts2 WHERE ts2.transaction_id = t.id)
         ) AS combined
         GROUP BY combined.category_id, week_start`,
      )
      .all(weekStartDay, ...yearRange(year), ...yearRange(year)) as Array<{ category_id: number; week_start: string; spent_cents: number }>

    const rolloverRows = db
      .prepare(
        `SELECT category_id, source_week_start, amount
         FROM budget_rollovers
         WHERE source_week_start >= ? AND source_week_start <= ? AND amount < 0`,
      )
      .all(`${year}-01-01`, `${year}-12-31`) as Array<{ category_id: number; source_week_start: string; amount: number }>

    function rolledForwardForRange(categoryId: number, start: string, end: string): number {
      return rolloverRows
        .filter((row) => row.category_id === categoryId && row.source_week_start >= start && row.source_week_start <= end)
        .reduce((total, row) => total - row.amount, 0)
    }

    // Build week-level spend lookup and collect week starts per category
    const spendByWeek = new Map<string, number>()
    const weeksByCat = new Map<number, string[]>()
    for (const s of weeklySpendingRows) {
      spendByWeek.set(`${s.category_id}:${s.week_start}`, s.spent_cents)
      if (!weeksByCat.has(s.category_id)) weeksByCat.set(s.category_id, [])
      weeksByCat.get(s.category_id)!.push(s.week_start)
    }
    // Ensure each category's weeks are sorted
    for (const weeks of weeksByCat.values()) weeks.sort()
    for (const rollover of rolloverRows) {
      if (!weeksByCat.has(rollover.category_id)) weeksByCat.set(rollover.category_id, [])
      if (!weeksByCat.get(rollover.category_id)!.includes(rollover.source_week_start)) {
        weeksByCat.get(rollover.category_id)!.push(rollover.source_week_start)
      }
    }
    for (const weeks of weeksByCat.values()) weeks.sort()

    // Spending per category per month (for monthly/quarterly/annual categories)
    const spendingRows = db
      .prepare(
        `SELECT combined.category_id,
                strftime('%m', combined.date) AS month,
                -SUM(combined.amount) AS spent_cents
         FROM (
           SELECT ts.amount, ts.category_id, t.date
           FROM transaction_splits ts
           JOIN transactions t ON t.id = ts.transaction_id
           WHERE t.type NOT IN ('transfer','cover','sweep')
             AND t.date >= ? AND t.date < ?
             AND ts.category_id IS NOT NULL
           UNION ALL
           SELECT t.amount, t.category_id, t.date
           FROM transactions t
           WHERE t.type NOT IN ('transfer','cover','sweep')
             AND t.date >= ? AND t.date < ?
             AND t.category_id IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM transaction_splits ts2 WHERE ts2.transaction_id = t.id)
         ) AS combined
         GROUP BY combined.category_id, month`,
      )
      .all(...yearRange(year), ...yearRange(year)) as Array<{ category_id: number; month: string; spent_cents: number }>

    // Current budgets (period + current amount — used for annual budget display and as fallback)
    const currentBudgets = db
      .prepare(
        `SELECT id AS category_id, budgeted_amount, period FROM budget_categories WHERE is_active = 1 AND is_unlisted = 0`,
      )
      .all() as Array<{ category_id: number; budgeted_amount: number; period: string }>

    const budgetMap = new Map<number, { amount: number; period: 'weekly' | 'fortnightly' | 'monthly' | 'quarterly' | 'annual' }>()
    for (const cb of currentBudgets) {
      budgetMap.set(cb.category_id, { amount: cb.budgeted_amount, period: normalizePeriod(cb.period) })
    }

    // Full budget history sorted ascending — used to find the amount in effect at each period start
    const allHistoryRows = db
      .prepare(
        `SELECT category_id, budgeted_amount, effective_from
         FROM budget_history
         ORDER BY category_id, effective_from ASC`,
      )
      .all() as Array<{ category_id: number; budgeted_amount: number; effective_from: string }>

    const historyByCat = new Map<number, Array<{ effectiveFrom: string; amount: number }>>()
    for (const h of allHistoryRows) {
      if (!historyByCat.has(h.category_id)) historyByCat.set(h.category_id, [])
      historyByCat.get(h.category_id)!.push({ effectiveFrom: h.effective_from, amount: h.budgeted_amount })
    }

    // Returns the budgeted amount in effect at the start of a given period
    function getBudgetAtDate(catId: number, periodStart: string): number {
      const history = historyByCat.get(catId)
      if (!history || history.length === 0) return budgetMap.get(catId)?.amount ?? 0
      let amount = history[0].amount
      for (const h of history) {
        if (h.effectiveFrom <= periodStart) amount = h.amount
        else break
      }
      return amount
    }

    // Build monthly spend lookup: `catId:month` -> cents
    const spendByMonth = new Map<string, number>()
    for (const s of spendingRows) {
      spendByMonth.set(`${s.category_id}:${s.month}`, s.spent_cents)
    }

    const MONTH_LABELS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
    const QUARTER_MONTHS: Record<string, string[]> = {
      Q1: ['01','02','03'], Q2: ['04','05','06'], Q3: ['07','08','09'], Q4: ['10','11','12'],
    }

    // Format a week_start ISO date as "Jan 5" (UTC, no timezone shift)
    function formatWeekLabel(isoDate: string): string {
      const [, m, d] = isoDate.split('-').map(Number)
      return `${MONTH_LABELS[m - 1]} ${d}`
    }

    // Accumulate per-category totals — one result row per category
    const catTotals = new Map<number, { spent: number; annualBudget: number; overspend: number }>()

    for (const cat of categories) {
      const budget = budgetMap.get(cat.id)
      if (!budget || budget.amount === 0) continue

      let totalOverspend = 0
      let totalSpent = 0

      if (budget.period === 'annual') {
        const periodStart = `${year}-01-01`
        const budgetAmount = getBudgetAtDate(cat.id, periodStart)
        const spent = spendingRows
          .filter((r) => r.category_id === cat.id)
          .reduce((s, r) => s + r.spent_cents, 0)
        totalSpent = spent
        totalOverspend = Math.max(0, spent - budgetAmount - rolledForwardForRange(cat.id, periodStart, `${year}-12-31`))
      } else if (budget.period === 'quarterly') {
        const quarterStarts: Record<string, string> = {
          Q1: `${year}-01-01`, Q2: `${year}-04-01`, Q3: `${year}-07-01`, Q4: `${year}-10-01`,
        }
        for (const [q, months] of Object.entries(QUARTER_MONTHS)) {
          const spent = months.reduce((s, m) => s + (spendByMonth.get(`${cat.id}:${m}`) ?? 0), 0)
          const quarterStart = quarterStarts[q]
          const quarterEnd = new Date(Date.UTC(Number(year), Number(months[months.length - 1]), 0)).toISOString().slice(0, 10)
          totalSpent += spent
          totalOverspend += Math.max(0, spent - getBudgetAtDate(cat.id, quarterStart) - rolledForwardForRange(cat.id, quarterStart, quarterEnd))
        }
      } else if (budget.period === 'monthly') {
        for (let m = 1; m <= 12; m++) {
          const monthStr = String(m).padStart(2, '0')
          const spent = spendByMonth.get(`${cat.id}:${monthStr}`) ?? 0
          const monthStart = `${year}-${monthStr}-01`
          const monthEnd = new Date(Date.UTC(Number(year), m, 0)).toISOString().slice(0, 10)
          totalSpent += spent
          totalOverspend += Math.max(0, spent - getBudgetAtDate(cat.id, monthStart) - rolledForwardForRange(cat.id, monthStart, monthEnd))
        }
      } else if (budget.period === 'fortnightly') {
        const weeks = weeksByCat.get(cat.id) ?? []
        for (let i = 0; i < weeks.length; i += 2) {
          const w1 = spendByWeek.get(`${cat.id}:${weeks[i]}`) ?? 0
          const w2 = i + 1 < weeks.length ? (spendByWeek.get(`${cat.id}:${weeks[i + 1]}`) ?? 0) : 0
          const spent = w1 + w2
          const fortnightEnd = new Date(new Date(`${weeks[i]}T00:00:00Z`).getTime() + 13 * 86400000).toISOString().slice(0, 10)
          totalSpent += spent
          totalOverspend += Math.max(0, spent - getBudgetAtDate(cat.id, weeks[i]) - rolledForwardForRange(cat.id, weeks[i], fortnightEnd))
        }
      } else {
        // weekly
        const weeks = weeksByCat.get(cat.id) ?? []
        for (const weekStart of weeks) {
          const spent = spendByWeek.get(`${cat.id}:${weekStart}`) ?? 0
          totalSpent += spent
          totalOverspend += Math.max(0, spent - getBudgetAtDate(cat.id, weekStart) - rolledForwardForRange(cat.id, weekStart, weekStart))
        }
      }

      if (totalOverspend > 0) {
        // Annual budget equivalent for context
        const periodsPerYear: Record<string, number> = { weekly: 52, fortnightly: 26, monthly: 12, quarterly: 4, annual: 1 }
        const annualBudget = Math.round(budget.amount * (periodsPerYear[budget.period] ?? 1))
        catTotals.set(cat.id, { spent: totalSpent, annualBudget, overspend: totalOverspend })
      }
    }

    const results: Array<{
      category: string
      group_name: string
      group_sort: number
      cat_sort: number
      spent_cents: number
      budgeted_cents: number
      overspend_cents: number
    }> = []

    for (const cat of categories) {
      const totals = catTotals.get(cat.id)
      if (!totals) continue
      results.push({
        category: cat.category,
        group_name: cat.group_name,
        group_sort: cat.group_sort,
        cat_sort: cat.cat_sort,
        spent_cents: totals.spent,
        budgeted_cents: totals.annualBudget,
        overspend_cents: totals.overspend,
      })
    }

    results.sort((a, b) => a.category.localeCompare(b.category, undefined, { sensitivity: 'base' }))

    return reply.send(results)
  })

  // GET /api/reports/payees?year=YYYY — income/expense per payee per month
  app.get('/api/reports/payees', { preHandler: authenticate }, async (request, reply) => {
    const query = yearSchema.safeParse(request.query)
    if (!query.success) return reply.code(400).send({ error: 'Invalid year' })
    const { year } = query.data
    const db = getDb()

    const rows = db
      .prepare(
        `SELECT t.payee,
                strftime('%m', t.date) AS month,
                SUM(CASE WHEN t.amount > 0 THEN t.amount ELSE 0 END) AS income_cents,
                SUM(CASE WHEN t.amount < 0 THEN ABS(t.amount) ELSE 0 END) AS expense_cents
         FROM transactions t
         WHERE t.type NOT IN ('transfer','cover','sweep')
           AND t.date >= ? AND t.date < ?
           AND t.payee IS NOT NULL AND t.payee != ''
         GROUP BY t.payee, month
         ORDER BY t.payee COLLATE NOCASE, month`,
      )
      .all(...yearRange(year)) as Array<{
      payee: string
      month: string
      income_cents: number
      expense_cents: number
    }>

    return reply.send(rows)
  })

  // GET /api/reports/goals — savings balance history + projection, plus debt payoff projections
  app.get('/api/reports/goals', { preHandler: authenticate }, async (_req, reply) => {
    const db = getDb()

    const buildSeries = (accountId: number, startingBal: number, goalBalance: number, isDebt = false) => {
      // Build a month -> net_change map from direct transactions on this account
      const directChanges = db
        .prepare(
          `SELECT date(date, '-' || CAST(strftime('%w', date) AS INTEGER) || ' days') AS month, SUM(amount) AS net_change
           FROM transactions
           WHERE account_id = ?
           GROUP BY month
           ORDER BY month`,
        )
        .all(accountId) as Array<{ month: string; net_change: number }>

      const historyMap = new Map<string, number>()
      for (const r of directChanges) historyMap.set(r.month, (historyMap.get(r.month) ?? 0) + r.net_change)

      // For debt accounts, also collect categorised payments made from other accounts.
      // These are tracked separately so they can be cleanly merged into both history and trend.
      const paymentMap = new Map<string, number>()
      if (isDebt) {
        // Debt payments are made from other accounts, categorised with a budget category
        // whose linked_account_id points to this debt account. These payments reduce the
        // outstanding balance (i.e. they are positive contributions to the running balance).
        const catPayments = db
          .prepare(
             `SELECT date(t.date, '-' || CAST(strftime('%w', t.date) AS INTEGER) || ' days') AS month, SUM(ABS(t.amount)) AS net_change
             FROM transactions t
             JOIN budget_categories bc ON t.category_id = bc.id
             WHERE bc.linked_account_id = ?
               AND t.account_id != ?
             GROUP BY month`,
          )
          .all(accountId, accountId) as Array<{ month: string; net_change: number }>

        for (const r of catPayments) paymentMap.set(r.month, (paymentMap.get(r.month) ?? 0) + r.net_change)

        const splitPayments = db
          .prepare(
             `SELECT date(t.date, '-' || CAST(strftime('%w', t.date) AS INTEGER) || ' days') AS month, SUM(ABS(s.amount)) AS net_change
             FROM transaction_splits s
             JOIN budget_categories bc ON s.category_id = bc.id
             JOIN transactions t ON s.transaction_id = t.id
             WHERE bc.linked_account_id = ?
               AND t.account_id != ?
             GROUP BY month`,
          )
          .all(accountId, accountId) as Array<{ month: string; net_change: number }>

        for (const r of splitPayments) paymentMap.set(r.month, (paymentMap.get(r.month) ?? 0) + r.net_change)

        for (const [month, amount] of paymentMap) {
          historyMap.set(month, (historyMap.get(month) ?? 0) + amount)
        }
      }

      const sortedMonths = Array.from(historyMap.keys()).sort()
      let running = startingBal
      const history: Array<{ month: string; balance: number }> = []
      for (const month of sortedMonths) {
        running += historyMap.get(month)!
        history.push({ month, balance: running })
      }

      // Compute the projection trend from real cash flows only — exclude starting balance
      // and reconciliation transactions (is_unlisted = 1) so a large initial debt entry
      // in the same month as payments doesn't swamp the average and kill the projection.
      const directTrend = db
        .prepare(
          `SELECT date(date, '-' || CAST(strftime('%w', date) AS INTEGER) || ' days') AS month, SUM(amount) AS net_change
           FROM transactions
           WHERE account_id = ?
             AND (category_id IS NULL OR category_id NOT IN (
               SELECT id FROM budget_categories WHERE is_unlisted = 1
             ))
           GROUP BY month
           ORDER BY month`,
        )
        .all(accountId) as Array<{ month: string; net_change: number }>

      const trendMap = new Map<string, number>()
      for (const r of directTrend) trendMap.set(r.month, (trendMap.get(r.month) ?? 0) + r.net_change)

      if (isDebt) {
        // Categorised payments are real recurring cash flows — add them to the trend map
        for (const [month, amount] of paymentMap) {
          trendMap.set(month, (trendMap.get(month) ?? 0) + amount)
        }
      }

      const trendRows = Array.from(trendMap.keys())
        .sort()
        .map((month) => ({ month, net_change: trendMap.get(month)! }))

      const recentTrend = trendRows.slice(-3)
      let avgDelta = 0
      if (recentTrend.length >= 2) {
        const totalChange = recentTrend.reduce((s, r) => s + r.net_change, 0)
        avgDelta = Math.round(totalChange / recentTrend.length)
      } else if (recentTrend.length === 1) {
        avgDelta = Math.round(recentTrend[0].net_change)
      }

      const projection: Array<{ month: string; balance: number }> = []
      if (avgDelta > 0) {
        const lastHistory = history.length > 0 ? history[history.length - 1] : null
        let lastMonth = lastHistory ? lastHistory.month : new Date().toISOString().slice(0, 7)
        let projBalance = lastHistory ? lastHistory.balance : startingBal

        for (let i = 0; i < 240; i++) {
          const [yr, mo] = lastMonth.split('-').map(Number)
          const nextMo = mo === 12 ? 1 : mo + 1
          const nextYr = mo === 12 ? yr + 1 : yr
          lastMonth = `${nextYr}-${String(nextMo).padStart(2, '0')}`
          projBalance = Math.round(projBalance + avgDelta)
          projection.push({ month: lastMonth, balance: projBalance })
          if (projBalance >= goalBalance) break
        }
      }

      return { history, projection }
    }

    const savingsAccounts = db
      .prepare(
        `SELECT id, name, goal_amount, goal_target_date, starting_balance,
                starting_balance + COALESCE((SELECT SUM(amount) FROM transactions WHERE account_id = a.id), 0) AS current_balance
         FROM accounts a
         WHERE type = 'savings' AND goal_amount IS NOT NULL AND is_active = 1 AND closed_at IS NULL
         ORDER BY name COLLATE NOCASE`,
      )
      .all() as Array<{ id: number; name: string; goal_amount: number; goal_target_date: string | null; starting_balance: number; current_balance: number }>

    const debtAccounts = db
      .prepare(
        `SELECT id, name, starting_balance,
                starting_balance
                + COALESCE((SELECT SUM(amount) FROM transactions WHERE account_id = a.id), 0)
                + COALESCE((
                    SELECT -SUM(pt.amount)
                    FROM transactions pt
                    WHERE pt.category_id IN (SELECT id FROM budget_categories WHERE linked_account_id = a.id) AND pt.account_id != a.id
                      AND pt.type = 'transaction' AND pt.amount < 0
                  ), 0)
                + COALESCE((
                    SELECT -SUM(ts.amount)
                    FROM transaction_splits ts
                    JOIN transactions pt ON ts.transaction_id = pt.id
                    WHERE ts.category_id IN (SELECT id FROM budget_categories WHERE linked_account_id = a.id) AND pt.account_id != a.id
                      AND pt.type = 'transaction' AND ts.amount < 0
                  ), 0) AS current_balance
         FROM accounts a
         WHERE type = 'debt' AND is_active = 1 AND closed_at IS NULL
         ORDER BY name COLLATE NOCASE`,
      )
      .all() as Array<{ id: number; name: string; starting_balance: number; current_balance: number }>

    const savings = savingsAccounts.map((account) => {
      const { history, projection } = buildSeries(account.id, account.starting_balance, account.goal_amount)
      return {
        type: 'savings' as const,
        accountId: account.id,
        name: account.name,
        goalAmount: account.goal_amount,
        goalTargetDate: account.goal_target_date,
        startingBalance: account.starting_balance,
        currentBalance: account.current_balance,
        history,
        projection,
      }
    })

    const debts = debtAccounts.map((account) => {
      const { history, projection } = buildSeries(account.id, account.starting_balance, 0, true)
      return {
        type: 'debt' as const,
        accountId: account.id,
        name: account.name,
        goalAmount: 0,
        goalTargetDate: null,
        startingBalance: account.starting_balance,
        currentBalance: account.current_balance,
        history,
        projection,
      }
    })

    return reply.send([...savings, ...debts])
  })

  // GET /api/reports/invsout?year=YYYY&accountId=N — total income vs expenses by month
  app.get('/api/reports/invsout', { preHandler: authenticate }, async (request, reply) => {
    const schema = yearSchema.extend({ accountId: z.coerce.number().int().positive().optional() })
    const query = schema.safeParse(request.query)
    if (!query.success) return reply.code(400).send({ error: 'Invalid query' })
    const { year, accountId } = query.data
    const db = getDb()

    // Include all transactions (regular, transfer, cover, sweep) except system-category
    // entries (starting balance, reconciliation) which are accounting artefacts, not real flows
    const accountFilter = accountId ? 'AND t.account_id = ?' : ''
    const params = accountId ? [...yearRange(year), accountId] : yearRange(year)

    const rows = db.prepare(
      `SELECT strftime('%m', t.date) AS month,
              SUM(CASE WHEN t.amount > 0 THEN t.amount ELSE 0 END) AS income_cents,
              SUM(CASE WHEN t.amount < 0 THEN -t.amount ELSE 0 END) AS expense_cents
       FROM transactions t
       WHERE t.date >= ? AND t.date < ?
         AND (
           t.category_id IS NULL
           OR t.category_id NOT IN (SELECT id FROM budget_categories WHERE is_system = 1)
         )
         ${accountFilter}
       GROUP BY month
       ORDER BY month`,
    ).all(...params)

    const typedRows = rows as Array<{ month: string; income_cents: number; expense_cents: number }>

    return reply.send(typedRows)
  })

  // GET /api/reports/networth — all-time monthly account balances and net worth
  app.get('/api/reports/networth', { preHandler: authenticate }, async (_req, reply) => {
    const db = getDb()

    const accounts = db
      .prepare(
        `SELECT id, name, type, starting_balance FROM accounts WHERE is_active = 1 AND closed_at IS NULL ORDER BY name COLLATE NOCASE`,
      )
      .all() as Array<{ id: number; name: string; type: string; starting_balance: number }>

    const accountHistories = accounts.map((account) => {
      const monthlyChanges = db
        .prepare(
          `SELECT date(date, '-' || CAST(strftime('%w', date) AS INTEGER) || ' days') AS month, SUM(amount) AS net_change
           FROM transactions
           WHERE account_id = ?
           GROUP BY month
           ORDER BY month`,
        )
        .all(account.id) as Array<{ month: string; net_change: number }>

      if (account.type === 'debt') {
        const categorizedPayments = db
          .prepare(
             `SELECT date(t.date, '-' || CAST(strftime('%w', t.date) AS INTEGER) || ' days') AS month, SUM(-t.amount) AS net_change
             FROM transactions t
             JOIN budget_categories bc ON t.category_id = bc.id
             WHERE bc.linked_account_id = ?
               AND t.account_id != ?
               AND t.type = 'transaction'
               AND t.amount < 0
             GROUP BY month`,
          )
          .all(account.id, account.id) as Array<{ month: string; net_change: number }>

        const splitPayments = db
          .prepare(
             `SELECT date(t.date, '-' || CAST(strftime('%w', t.date) AS INTEGER) || ' days') AS month, SUM(-s.amount) AS net_change
             FROM transaction_splits s
             JOIN transactions t ON s.transaction_id = t.id
             JOIN budget_categories bc ON s.category_id = bc.id
             WHERE bc.linked_account_id = ?
               AND t.account_id != ?
               AND t.type = 'transaction'
               AND s.amount < 0
             GROUP BY month`,
          )
          .all(account.id, account.id) as Array<{ month: string; net_change: number }>

        const changesByMonth = new Map(monthlyChanges.map((row) => [row.month, row.net_change]))
        for (const row of [...categorizedPayments, ...splitPayments]) {
          changesByMonth.set(row.month, (changesByMonth.get(row.month) ?? 0) + row.net_change)
        }
        monthlyChanges.length = 0
        monthlyChanges.push(
          ...Array.from(changesByMonth.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([month, net_change]) => ({ month, net_change })),
        )
      }

      let running = account.starting_balance
      const history: Array<{ month: string; balance: number }> = []
      for (const row of monthlyChanges) {
        running += row.net_change
        history.push({ month: row.month, balance: running })
      }

      return { id: account.id, name: account.name, type: account.type, startingBalance: account.starting_balance, history }
    })

    // Build investment portfolio history from price snapshots × running quantity
    const investmentTxRows = db
      .prepare(
        `SELECT strftime('%Y-%m', date) AS month, investment_ticker AS ticker,
                SUM(investment_quantity) AS qty_change
         FROM transactions
         WHERE investment_ticker IS NOT NULL
         GROUP BY month, investment_ticker
         ORDER BY month`,
      )
      .all() as Array<{ month: string; ticker: string; qty_change: number }>

    const priceHistoryRows = db
      .prepare(`SELECT month, ticker, price_cents FROM share_price_history ORDER BY month`)
      .all() as Array<{ month: string; ticker: string; price_cents: number }>

    if (priceHistoryRows.length > 0) {
      // Build cumulative quantity per ticker over time
      const runningQty = new Map<string, number>()
      const qtyByMonth = new Map<string, Map<string, number>>()
      for (const row of investmentTxRows) {
        const prev = runningQty.get(row.ticker) ?? 0
        runningQty.set(row.ticker, prev + row.qty_change)
        if (!qtyByMonth.has(row.month)) qtyByMonth.set(row.month, new Map())
        qtyByMonth.get(row.month)!.set(row.ticker, runningQty.get(row.ticker)!)
      }

      // Build portfolio value per price-history month
      const portfolioByMonth = new Map<string, number>()
      const allPriceMonths = [...new Set(priceHistoryRows.map((r) => r.month))].sort()
      const lastQty = new Map<string, number>()
      const pricesByMonth = new Map<string, typeof priceHistoryRows>()
      for (const row of priceHistoryRows) {
        if (!pricesByMonth.has(row.month)) pricesByMonth.set(row.month, [])
        pricesByMonth.get(row.month)!.push(row)
      }
      // Both lists are in ascending month order, so advance through quantity changes with a cursor
      const qtyMonths = [...qtyByMonth.entries()]
      let qtyCursor = 0

      for (const month of allPriceMonths) {
        while (qtyCursor < qtyMonths.length && qtyMonths[qtyCursor][0] <= month) {
          for (const [t, q] of qtyMonths[qtyCursor][1]) lastQty.set(t, q)
          qtyCursor++
        }
        let total = 0
        for (const pr of pricesByMonth.get(month) ?? []) {
          total += (lastQty.get(pr.ticker) ?? 0) * pr.price_cents
        }
        portfolioByMonth.set(month, Math.round(total))
      }

      // Inject virtual "Investment Portfolio" entry
      accountHistories.push({
        id: -1,
        name: 'Investment Portfolio',
        type: 'investment_portfolio',
        startingBalance: 0,
        history: [...portfolioByMonth.entries()].map(([month, balance]) => ({ month, balance })),
      })
    }

    // Collect all distinct months across all accounts
    const allMonths = Array.from(
      new Set(accountHistories.flatMap((a) => a.history.map((h) => h.month))),
    ).sort()

    // Net worth per month: sum latest known balance for each account. Histories are in ascending
    // month order, so each account keeps a cursor at its latest point at or before the month.
    const cursors = accountHistories.map(() => -1)
    const netWorth = allMonths.map((month) => {
      let total = 0
      accountHistories.forEach((account, i) => {
        while (cursors[i] + 1 < account.history.length && account.history[cursors[i] + 1].month <= month) cursors[i]++
        const point = account.history[cursors[i]]
        // If no history exists before this month, the account balance equals its starting balance
        total += point ? point.balance : account.history.length === 0 ? 0 : account.startingBalance
      })
      return { month, balance: total }
    })

    return reply.send({ accounts: accountHistories, netWorth })
  })
}
