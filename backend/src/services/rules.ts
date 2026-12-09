import type { DatabaseSync } from 'node:sqlite'

export type ConditionField = 'date' | 'account' | 'payee' | 'description' | 'category' | 'amount'
export type ActionField = 'date' | 'account' | 'payee' | 'description' | 'category' | 'amount' | 'type'
export type Operator = 'is' | 'is_not' | 'contains' | 'starts_with' | 'ends_with'
export type ConditionLogic = 'AND' | 'OR'

export interface RuleCondition {
  field: ConditionField
  operator: Operator
  value: string
}

export interface RuleAction {
  field: ActionField
  value: string
}

export interface LoadedRule {
  id: number
  name: string
  condition_logic: ConditionLogic
  conditions: RuleCondition[]
  actions: RuleAction[]
}

export interface TransactionInput {
  date: string
  accountId: number
  payee: string | null
  description: string | null
  amount: number // integer cents
  categoryId: number | null
  type: 'transaction' | 'transfer' | 'sweep'
}

function getFieldValue(field: ConditionField, tx: TransactionInput): string {
  switch (field) {
    case 'date': return tx.date
    case 'account': return String(tx.accountId)
    case 'payee': return tx.payee ?? ''
    case 'description': return tx.description ?? ''
    case 'category': return tx.categoryId != null ? String(tx.categoryId) : ''
    case 'amount': return String(Math.abs(tx.amount) / 100)
  }
}

function matchCondition(cond: RuleCondition, tx: TransactionInput): boolean {
  const rawValue = getFieldValue(cond.field, tx)

  // Amount: numeric comparison only
  if (cond.field === 'amount') {
    const txAmount = Math.abs(tx.amount) / 100
    const condAmount = parseFloat(cond.value)
    if (isNaN(condAmount)) return false
    switch (cond.operator) {
      case 'is': return Math.abs(txAmount - condAmount) < 0.005
      case 'is_not': return Math.abs(txAmount - condAmount) >= 0.005
      default: return false
    }
  }

  // Account/category: ID equality only
  if (cond.field === 'account' || cond.field === 'category') {
    switch (cond.operator) {
      case 'is': return rawValue === cond.value
      case 'is_not': return rawValue !== cond.value
      default: return false
    }
  }

  // Text fields (date, payee, description): case-insensitive string ops
  const rawLower = rawValue.toLowerCase()
  const condLower = cond.value.toLowerCase()
  if (condLower === '' && cond.operator !== 'is' && cond.operator !== 'is_not') return false

  switch (cond.operator) {
    case 'is': return rawLower === condLower
    case 'is_not': return rawLower !== condLower
    case 'contains': return rawLower.includes(condLower)
    case 'starts_with': return rawLower.startsWith(condLower)
    case 'ends_with': return rawLower.endsWith(condLower)
  }
}

function ruleMatches(rule: LoadedRule, tx: TransactionInput): boolean {
  if (rule.conditions.length === 0) return false
  if (rule.condition_logic === 'AND') {
    return rule.conditions.every((c) => matchCondition(c, tx))
  }
  return rule.conditions.some((c) => matchCondition(c, tx))
}

function applyActions(actions: RuleAction[], tx: TransactionInput): TransactionInput {
  const result = { ...tx }
  for (const action of actions) {
    switch (action.field) {
      case 'date':
        result.date = action.value
        break
      case 'account': {
        const id = parseInt(action.value, 10)
        if (!isNaN(id)) result.accountId = id
        break
      }
      case 'payee':
        result.payee = action.value || null
        break
      case 'description':
        result.description = action.value || null
        break
      case 'category':
        result.categoryId = action.value ? parseInt(action.value, 10) : null
        break
      case 'amount': {
        const parsed = parseFloat(action.value)
        if (!isNaN(parsed)) {
          const sign = tx.amount <= 0 ? -1 : 1
          result.amount = Math.round(parsed * 100) * sign
        }
        break
      }
      case 'type':
        if (tx.type === 'transaction' && action.value === 'transfer') result.type = 'transfer'
        break
    }
  }
  if (result.type === 'transfer') result.categoryId = null
  return result
}

export function loadEnabledRules(db: DatabaseSync): LoadedRule[] {
  const ruleRows = db
    .prepare(
      `SELECT r.id, r.name, r.condition_logic FROM rules r
       LEFT JOIN rule_groups g ON g.id = r.group_id
       WHERE r.is_enabled = 1 ORDER BY g.sort_order, g.id, r.sort_order, r.id`,
    )
    .all() as Array<{ id: number; name: string; condition_logic: string }>

  if (ruleRows.length === 0) return []

  const ids = ruleRows.map((r) => r.id)
  const placeholders = ids.map(() => '?').join(',')

  const condRows = db
    .prepare(
      `SELECT rule_id, field, operator, value FROM rule_conditions WHERE rule_id IN (${placeholders}) ORDER BY id`,
    )
    .all(...ids) as Array<{ rule_id: number; field: string; operator: string; value: string }>

  const actionRows = db
    .prepare(
      `SELECT rule_id, field, value FROM rule_actions WHERE rule_id IN (${placeholders}) ORDER BY id`,
    )
    .all(...ids) as Array<{ rule_id: number; field: string; value: string }>

  const condsByRule = new Map<number, RuleCondition[]>()
  for (const c of condRows) {
    const arr = condsByRule.get(c.rule_id) ?? []
    arr.push({ field: c.field as ConditionField, operator: c.operator as Operator, value: c.value })
    condsByRule.set(c.rule_id, arr)
  }

  const actionsByRule = new Map<number, RuleAction[]>()
  for (const a of actionRows) {
    const arr = actionsByRule.get(a.rule_id) ?? []
    arr.push({ field: a.field as ActionField, value: a.value })
    actionsByRule.set(a.rule_id, arr)
  }

  return orderBySpecificity(ruleRows.map((r) => ({
    id: r.id,
    name: r.name,
    condition_logic: r.condition_logic as ConditionLogic,
    conditions: condsByRule.get(r.id) ?? [],
    actions: actionsByRule.get(r.id) ?? [],
  })))
}

/** Pass `rules` when applying to many transactions, so they're loaded once rather than per row. */
export function applyRules(tx: TransactionInput, db: DatabaseSync, rules = loadEnabledRules(db)): TransactionInput {
  let result = { ...tx }
  for (const rule of rules) {
    if (ruleMatches(rule, result)) {
      result = applyActions(rule.actions, result)
    }
  }
  return result
}

export function runSingleRule(ruleId: number, db: DatabaseSync): number {
  const ruleRow = db
    .prepare(`SELECT id, name, condition_logic FROM rules WHERE id = ? AND is_enabled = 1`)
    .get(ruleId) as { id: number; name: string; condition_logic: string } | undefined

  if (!ruleRow) return 0

  const conditions = db
    .prepare(`SELECT field, operator, value FROM rule_conditions WHERE rule_id = ? ORDER BY id`)
    .all(ruleId) as unknown as RuleCondition[]

  const actions = db
    .prepare(`SELECT field, value FROM rule_actions WHERE rule_id = ? ORDER BY id`)
    .all(ruleId) as unknown as RuleAction[]

  const rule: LoadedRule = {
    id: ruleRow.id,
    name: ruleRow.name,
    condition_logic: ruleRow.condition_logic as ConditionLogic,
    conditions,
    actions,
  }

  return runRulesOnAllTransactions(db, [rule])
}

export function runRulesOnAllTransactions(db: DatabaseSync, rules?: LoadedRule[]): number {
  const rulesToRun = rules ?? loadEnabledRules(db)
  if (rulesToRun.length === 0) return 0

  const txRows = db
    .prepare(
      `SELECT id, date, account_id, payee, description, amount, category_id
       FROM transactions WHERE type = 'transaction' AND ignore_rules = 0`,
    )
    .all() as Array<{
    id: number
    date: string
    account_id: number
    payee: string | null
    description: string | null
    amount: number
    category_id: number | null
  }>

  const now = new Date().toISOString()
  const updateStmt = db.prepare(
    `UPDATE transactions
     SET date = ?, account_id = ?, payee = ?, description = ?, amount = ?, category_id = ?, type = ?,
       investment_ticker = CASE WHEN ? = 'transfer' THEN NULL ELSE investment_ticker END,
       investment_quantity = CASE WHEN ? = 'transfer' THEN NULL ELSE investment_quantity END,
       investment_trade_value_cents = CASE WHEN ? = 'transfer' THEN NULL ELSE investment_trade_value_cents END,
       investment_fee_cents = CASE WHEN ? = 'transfer' THEN 0 ELSE investment_fee_cents END, updated_at = ?
     WHERE id = ?`,
  )

  let updatedCount = 0

  db.exec('BEGIN TRANSACTION')
  try {
    for (const tx of txRows) {
      const input: TransactionInput = {
        date: tx.date,
        accountId: tx.account_id,
        payee: tx.payee,
        description: tx.description,
        amount: tx.amount,
        categoryId: tx.category_id,
        type: 'transaction',
      }

      let result = { ...input }
      for (const rule of rulesToRun) {
        if (ruleMatches(rule, result)) {
          result = applyActions(rule.actions, result)
        }
      }

      const changed =
        result.date !== input.date ||
        result.accountId !== input.accountId ||
        result.payee !== input.payee ||
        result.description !== input.description ||
        result.amount !== input.amount ||
        result.categoryId !== input.categoryId ||
        result.type !== input.type

      if (changed) {
        updateStmt.run(
          result.date,
          result.accountId,
          result.payee,
          result.description,
          result.amount,
          result.categoryId,
          result.type,
          result.type,
          result.type,
          result.type,
          result.type,
          now,
          tx.id,
        )
        if (result.type === 'transfer') {
          db.prepare('DELETE FROM transaction_splits WHERE transaction_id = ?').run(tx.id)
        }
        updatedCount++
      }
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }

  return updatedCount
}

// ─── Overlap, specificity & conflict detection ───────────────────────────────
//
// A rule is treated as a list of "clauses" (match paths): an AND rule is a single
// clause containing all its conditions; an OR rule has one clause per condition.

type Clause = RuleCondition[]

function toClauses(conditions: RuleCondition[], logic: ConditionLogic): Clause[] {
  return logic === 'AND' ? [conditions] : conditions.map((c) => [c])
}

function sameValue(field: ConditionField, a: string, b: string): boolean {
  if (field === 'amount') return Math.abs(parseFloat(a) - parseFloat(b)) < 0.005
  return a.toLowerCase() === b.toLowerCase()
}

// Does an "is v" value satisfy condition c?
function exactValueSatisfies(field: ConditionField, v: string, c: RuleCondition): boolean {
  const lv = v.toLowerCase()
  const cv = c.value.toLowerCase()
  switch (c.operator) {
    case 'is': return sameValue(field, v, c.value)
    case 'is_not': return !sameValue(field, v, c.value)
    case 'contains': return lv.includes(cv)
    case 'starts_with': return lv.startsWith(cv)
    case 'ends_with': return lv.endsWith(cv)
  }
}

// Every value matching a also matches b
function conditionImplies(a: RuleCondition, b: RuleCondition): boolean {
  if (a.field !== b.field) return false
  if (a.operator === 'is') return exactValueSatisfies(a.field, a.value, b)
  const av = a.value.toLowerCase()
  const bv = b.value.toLowerCase()
  if (a.operator === b.operator) {
    switch (a.operator) {
      case 'is_not': return sameValue(a.field, a.value, b.value)
      case 'contains': return av.includes(bv)
      case 'starts_with': return av.startsWith(bv)
      case 'ends_with': return av.endsWith(bv)
    }
  }
  if (b.operator === 'contains' && (a.operator === 'starts_with' || a.operator === 'ends_with')) {
    return av.includes(bv)
  }
  return false
}

const PATTERN_OPERATORS: Operator[] = ['contains', 'starts_with', 'ends_with']

// Treat a and b as never matching the same transaction. Exact for "is" and same-anchor
// patterns. For other text patterns (e.g. contains "Coles" vs contains "Direct Debit"),
// unrelated values are assumed to target different merchants — otherwise almost every
// pair of rules could theoretically overlap.
function conditionsExclusive(a: RuleCondition, b: RuleCondition): boolean {
  if (a.field !== b.field) return false
  if (a.operator === 'is') return !exactValueSatisfies(a.field, a.value, b)
  if (b.operator === 'is') return !exactValueSatisfies(b.field, b.value, a)
  const av = a.value.toLowerCase()
  const bv = b.value.toLowerCase()
  if (a.operator === 'starts_with' && b.operator === 'starts_with') return !av.startsWith(bv) && !bv.startsWith(av)
  if (a.operator === 'ends_with' && b.operator === 'ends_with') return !av.endsWith(bv) && !bv.endsWith(av)
  if (PATTERN_OPERATORS.includes(a.operator) && PATTERN_OPERATORS.includes(b.operator)) {
    return !av.includes(bv) && !bv.includes(av)
  }
  return false
}

function clausesCouldOverlap(a: Clause, b: Clause): boolean {
  return !a.some((ca) => b.some((cb) => conditionsExclusive(ca, cb)))
}

function clauseImplies(a: Clause, b: Clause): boolean {
  return b.every((cb) => a.some((ca) => conditionImplies(ca, cb)))
}

function rulesCouldOverlap(a: Clause[], b: Clause[]): boolean {
  return a.some((ca) => b.some((cb) => clausesCouldOverlap(ca, cb)))
}

// Every transaction matching rule a also matches rule b (a is at least as specific as b)
function ruleImplies(a: Clause[], b: Clause[]): boolean {
  return a.length > 0 && a.every((ca) => b.some((cb) => clauseImplies(ca, cb)))
}

function strictlyRefines(a: Clause[], b: Clause[]): boolean {
  return ruleImplies(a, b) && !ruleImplies(b, a)
}

// Stable topological order: a rule that strictly refines another always runs after it,
// so the more specific rule's actions win. Otherwise the existing order is kept.
function orderBySpecificity(rules: LoadedRule[]): LoadedRule[] {
  const clauses = rules.map((r) => toClauses(r.conditions, r.condition_logic))
  const remaining = rules.map((_, i) => i)
  const ordered: LoadedRule[] = []
  while (remaining.length > 0) {
    // Pick the first rule that doesn't refine any other remaining rule
    const pos = remaining.findIndex((i) => !remaining.some((j) => j !== i && strictlyRefines(clauses[i], clauses[j])))
    const [next] = remaining.splice(pos === -1 ? 0 : pos, 1)
    ordered.push(rules[next])
  }
  return ordered
}

export function checkConflict(
  ruleId: number | null,
  conditions: RuleCondition[],
  logic: ConditionLogic,
  actions: Array<{ field: string; value: string }>,
  db: DatabaseSync,
): { id: number; name: string } | null {
  if (actions.length === 0 || conditions.length === 0) return null

  // Disabled rules never run, so they can't conflict
  const whereClause = ruleId != null ? 'WHERE r.is_enabled = 1 AND r.id != ?' : 'WHERE r.is_enabled = 1'
  const params: number[] = ruleId != null ? [ruleId] : []

  const otherRules = db
    .prepare(`SELECT r.id, r.name, r.condition_logic FROM rules r ${whereClause} ORDER BY r.id`)
    .all(...params) as Array<{ id: number; name: string; condition_logic: string }>

  if (otherRules.length === 0) return null

  const otherIds = otherRules.map((r) => r.id)
  const otherPlaceholders = otherIds.map(() => '?').join(',')

  const allOtherConds = db
    .prepare(`SELECT rule_id, field, operator, value FROM rule_conditions WHERE rule_id IN (${otherPlaceholders}) ORDER BY id`)
    .all(...otherIds) as Array<{ rule_id: number; field: string; operator: string; value: string }>

  const allOtherActions = db
    .prepare(`SELECT rule_id, field, value FROM rule_actions WHERE rule_id IN (${otherPlaceholders})`)
    .all(...otherIds) as Array<{ rule_id: number; field: string; value: string }>

  const condsByOtherRule = new Map<number, RuleCondition[]>()
  for (const c of allOtherConds) {
    const arr = condsByOtherRule.get(c.rule_id) ?? []
    arr.push({ field: c.field as ConditionField, operator: c.operator as Operator, value: c.value })
    condsByOtherRule.set(c.rule_id, arr)
  }

  const actionsByRule = new Map<number, Array<{ field: string; value: string }>>()
  for (const a of allOtherActions) {
    const arr = actionsByRule.get(a.rule_id) ?? []
    arr.push(a)
    actionsByRule.set(a.rule_id, arr)
  }

  const clauses = toClauses(conditions, logic)

  for (const other of otherRules) {
    // Only a conflict if both rules set the same field to different values
    const otherActions = actionsByRule.get(other.id) ?? []
    const disagrees = otherActions.some((oa) => actions.some((a) => a.field === oa.field && a.value !== oa.value))
    if (!disagrees) continue

    const otherClauses = toClauses(condsByOtherRule.get(other.id) ?? [], other.condition_logic as ConditionLogic)
    if (!rulesCouldOverlap(clauses, otherClauses)) continue

    // One rule is a more specific version of the other — the specific one wins, no ambiguity
    if (strictlyRefines(clauses, otherClauses) || strictlyRefines(otherClauses, clauses)) continue

    return { id: other.id, name: other.name }
  }

  return null
}
