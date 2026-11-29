import { useState, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { format, parseISO } from 'date-fns'
import { BudgetCategory, BalanceAdjustment } from '../../api/budget'
import { formatMoney } from '../ui/AmountDisplay'

type BreakdownCategory = Pick<
  BudgetCategory,
  'budgetedAmount' | 'spent' | 'adjustments' | 'rolledInFrom' | 'rolledOut' | 'rolloverIdOut' | 'balance'
>

export type UndoTarget = { type: 'cover' | 'sweep' | 'rollover'; id: number }

// ─── Icons (shared by row actions, row badges and the breakdown) ─────────────

export function CoverIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2v11" />
      <path d="M12 22l-6-9h12z" fill="currentColor" />
      <path d="M5 22h14" />
    </svg>
  )
}

export function SweepIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 2h14" />
      <path d="M12 2l-6 9h12z" fill="currentColor" />
      <path d="M12 11v11" />
    </svg>
  )
}

export function RollForwardIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="23 4 23 10 17 10" />
      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
    </svg>
  )
}

// ─── Labels ──────────────────────────────────────────────────────────────────

const ADJUSTMENT_LABELS: Record<BalanceAdjustment['kind'], string> = {
  covered: 'Covered by',
  covering: 'Covering',
  sweptOut: 'Swept to',
  sweptIn: 'Swept from',
}

const ADJUSTMENT_SIGN: Record<BalanceAdjustment['kind'], 1 | -1> = {
  covered: 1,
  covering: -1,
  sweptOut: -1,
  sweptIn: 1,
}

export function formatWeekOf(weekStart: string): string {
  return `wk of ${format(parseISO(weekStart), 'd MMM')}`
}

const ADJUSTMENT_FALLBACK_LABELS: Record<BalanceAdjustment['kind'], string> = {
  covered: 'Covered',
  covering: 'Covering',
  sweptOut: 'Swept out',
  sweptIn: 'Swept in',
}

function adjustmentLabel(a: BalanceAdjustment): string {
  return a.counterpart ? `${ADJUSTMENT_LABELS[a.kind]} ${a.counterpart}` : ADJUSTMENT_FALLBACK_LABELS[a.kind]
}

// ─── Row badges ──────────────────────────────────────────────────────────────

/**
 * One small icon per kind of balance adjustment. Colour shows direction:
 * green = money into this category, grey = moved out, red = overspending carried in.
 */
export function AdjustmentBadges({ cat }: { cat: BreakdownCategory }) {
  const byKind = (kind: BalanceAdjustment['kind']) => cat.adjustments.filter((a) => a.kind === kind)
  const describe = (items: BalanceAdjustment[]) =>
    items.map((a) => `${adjustmentLabel(a)} (${formatMoney(a.amount)})`).join('\n')
  const rolledIn = cat.rolledInFrom.reduce((sum, r) => sum + r.amount, 0)

  const badges = [
    { key: 'covered', items: byKind('covered'), icon: <CoverIcon size={12} />, colour: 'text-accent-dim' },
    { key: 'covering', items: byKind('covering'), icon: <CoverIcon size={12} />, colour: 'text-transfer' },
    { key: 'sweptIn', items: byKind('sweptIn'), icon: <SweepIcon size={12} />, colour: 'text-accent-dim' },
    { key: 'sweptOut', items: byKind('sweptOut'), icon: <SweepIcon size={12} />, colour: 'text-transfer' },
  ]
    .filter((b) => b.items.length > 0)
    .map((b) => ({ key: b.key, icon: b.icon, colour: b.colour, title: describe(b.items) }))

  if (rolledIn !== 0) {
    badges.push({
      key: 'rolledIn',
      icon: <RollForwardIcon size={12} />,
      colour: rolledIn > 0 ? 'text-accent-dim' : 'text-danger',
      title: cat.rolledInFrom.map((r) => `Rolled in from ${formatWeekOf(r.sourceWeekStart)} (${formatMoney(r.amount)})`).join('\n'),
    })
  }
  if (cat.rolloverIdOut !== null) {
    badges.push({
      key: 'rolledOut',
      icon: <RollForwardIcon size={12} />,
      colour: 'text-transfer',
      title: `Rolled forward to next period (${formatMoney(cat.rolledOut)})`,
    })
  }

  if (badges.length === 0) return null
  return (
    <span className="inline-flex items-center gap-1.5 shrink-0">
      {badges.map((b) => (
        <span key={b.key} title={b.title} aria-label={b.title} className={b.colour}>
          {b.icon}
        </span>
      ))}
    </span>
  )
}

// ─── Breakdown ───────────────────────────────────────────────────────────────

interface BreakdownLine {
  key: string
  label: string
  cents: number
  undo?: UndoTarget
}

/** Each line is its signed effect on the balance, so the lines always sum to cat.balance. */
function breakdownLines(cat: BreakdownCategory): BreakdownLine[] {
  const lines: BreakdownLine[] = [
    { key: 'budgeted', label: 'Budgeted', cents: cat.budgetedAmount },
    { key: 'spent', label: 'Spent', cents: -cat.spent },
    ...cat.adjustments.map((a, i) => ({
      key: `adj-${i}`,
      label: adjustmentLabel(a),
      cents: ADJUSTMENT_SIGN[a.kind] * a.amount,
      undo: a.undoTransactionId !== null
        ? { type: a.kind === 'covered' || a.kind === 'covering' ? 'cover' as const : 'sweep' as const, id: a.undoTransactionId }
        : undefined,
    })),
    ...cat.rolledInFrom.map((r) => ({
      key: `in-${r.sourceWeekStart}`,
      label: `Rolled in from ${formatWeekOf(r.sourceWeekStart)}`,
      cents: r.amount,
    })),
    {
      key: 'out',
      label: 'Rolled forward',
      cents: -cat.rolledOut,
      undo: cat.rolloverIdOut !== null ? { type: 'rollover', id: cat.rolloverIdOut } : undefined,
    },
  ]
  return lines.filter((l) => l.cents !== 0)
}

export function BalanceBreakdown({ cat, onUndo }: { cat: BreakdownCategory; onUndo?: (target: UndoTarget) => void }) {
  return (
    <div className="text-xs font-mono tabular-nums">
      {breakdownLines(cat).map((line) => (
        <div key={line.key} className="flex items-center justify-between gap-6 py-0.5">
          <span className="font-sans text-muted">{line.label}</span>
          <span className="flex items-center gap-2">
            <span className={line.cents < 0 ? 'text-danger' : 'text-secondary'}>{formatMoney(line.cents)}</span>
            {onUndo && line.undo && (
              <button
                type="button"
                title={`Undo: ${line.label}`}
                onClick={() => onUndo(line.undo!)}
                className="font-sans text-muted hover:text-danger transition-colors"
              >
                ×
              </button>
            )}
          </span>
        </div>
      ))}
      <div className="flex justify-between gap-6 border-t border-border mt-1 pt-1">
        <span className="font-sans text-primary">Balance</span>
        <span className={cat.balance < 0 ? 'text-danger font-semibold' : 'text-primary font-semibold'}>{formatMoney(cat.balance)}</span>
      </div>
    </div>
  )
}

/** Shows the balance breakdown in a hover popover on devices with a real pointer. */
export function BalanceHover({ cat, children }: { cat: BreakdownCategory; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number } | null>(null)

  const show = () => {
    if (!ref.current || !window.matchMedia('(hover: hover)').matches) return
    const rect = ref.current.getBoundingClientRect()
    const right = window.innerWidth - rect.right
    setPos(rect.bottom > window.innerHeight - 220
      ? { bottom: window.innerHeight - rect.top + 6, right }
      : { top: rect.bottom + 6, right })
  }

  return (
    <span ref={ref} onMouseEnter={show} onMouseLeave={() => setPos(null)}>
      {children}
      {pos && createPortal(
        <div
          className="fixed z-50 min-w-[14rem] rounded-lg border border-border bg-surface-2 px-3 py-2 shadow-lg pointer-events-none text-left"
          style={pos}
        >
          <BalanceBreakdown cat={cat} />
        </div>,
        document.body,
      )}
    </span>
  )
}
