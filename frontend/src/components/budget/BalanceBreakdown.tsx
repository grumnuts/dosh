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

export function RolledInIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 3h4a5 5 0 0 1 5 5v5" />
      <path d="M12 22l-6-9h12z" fill="currentColor" />
      <path d="M5 22h14" />
    </svg>
  )
}

// Status icons: the icon shows which way the money moved (in, out, rolled in, rolled
// forward); the colour shows whether it was excess money (green) or overspending (red).
// Action buttons follow the state they act on: Cover red, Sweep green, Roll Forward blue.
const EXCESS = 'text-accent'
const OVERSPEND = 'text-danger'

export const ACTION_BUTTON_CLASS = 'text-blue-400 hover:text-blue-300 transition-colors'
export const COVER_BUTTON_CLASS = 'text-danger hover:text-danger/70 transition-colors'
export const SWEEP_BUTTON_CLASS = 'text-accent hover:text-accent/70 transition-colors'

// ─── Labels ──────────────────────────────────────────────────────────────────

const ADJUSTMENT_LABELS: Record<BalanceAdjustment['kind'], string> = {
  covered: 'Covered by',
  covering: 'Covering',
  sweptOut: 'Swept to',
  sweptIn: 'Swept from',
  transferIn: 'Transfer from',
  transferOut: 'Transfer to',
}

const ADJUSTMENT_SIGN: Record<BalanceAdjustment['kind'], 1 | -1> = {
  covered: 1,
  covering: -1,
  sweptOut: -1,
  sweptIn: 1,
  transferIn: 1,
  transferOut: -1,
}

export function formatWeekOf(weekStart: string): string {
  return `wk of ${format(parseISO(weekStart), 'd MMM')}`
}

const ADJUSTMENT_FALLBACK_LABELS: Record<BalanceAdjustment['kind'], string> = {
  covered: 'Covered',
  covering: 'Covering',
  sweptOut: 'Swept out',
  sweptIn: 'Swept in',
  transferIn: 'Transfer in',
  transferOut: 'Transfer out',
}

function adjustmentLabel(a: BalanceAdjustment): string {
  return a.counterpart ? `${ADJUSTMENT_LABELS[a.kind]} ${a.counterpart}` : ADJUSTMENT_FALLBACK_LABELS[a.kind]
}

// ─── Row badges ──────────────────────────────────────────────────────────────

/** One small icon per kind of balance adjustment: green for excess money, red for overspending. */
export function AdjustmentBadges({ cat }: { cat: BreakdownCategory }) {
  const byKind = (kind: BalanceAdjustment['kind']) => cat.adjustments.filter((a) => a.kind === kind)
  const describe = (items: BalanceAdjustment[]) =>
    items.map((a) => `${adjustmentLabel(a)} (${formatMoney(a.amount)})`).join('\n')
  const rolledIn = cat.rolledInFrom.reduce((sum, r) => sum + r.amount, 0)

  const badges = [
    { key: 'covered', items: byKind('covered'), icon: <CoverIcon size={12} />, colour: OVERSPEND },
    { key: 'covering', items: byKind('covering'), icon: <SweepIcon size={12} />, colour: OVERSPEND },
    { key: 'sweptIn', items: byKind('sweptIn'), icon: <CoverIcon size={12} />, colour: EXCESS },
    { key: 'sweptOut', items: byKind('sweptOut'), icon: <SweepIcon size={12} />, colour: EXCESS },
    { key: 'transferIn', items: byKind('transferIn'), icon: <CoverIcon size={12} />, colour: 'text-transfer' },
    { key: 'transferOut', items: byKind('transferOut'), icon: <SweepIcon size={12} />, colour: 'text-transfer' },
  ]
    .filter((b) => b.items.length > 0)
    .map((b) => ({ key: b.key, icon: b.icon, colour: b.colour, title: describe(b.items) }))

  if (rolledIn !== 0) {
    badges.push({
      key: 'rolledIn',
      icon: <RolledInIcon size={12} />,
      colour: rolledIn > 0 ? EXCESS : OVERSPEND,
      title: cat.rolledInFrom.map((r) => `Rolled in from ${formatWeekOf(r.sourceWeekStart)} (${formatMoney(r.amount)})`).join('\n'),
    })
  }
  if (cat.rolloverIdOut !== null) {
    badges.push({
      key: 'rolledOut',
      icon: <RollForwardIcon size={12} />,
      colour: cat.rolledOut > 0 ? EXCESS : OVERSPEND,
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
      undo: { type: 'rollover' as const, id: r.id },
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

interface BalanceBreakdownProps {
  cat: BreakdownCategory
  /** Undos marked in the editor but not yet saved; shown struck through */
  pendingUndos?: UndoTarget[]
  onToggleUndo?: (target: UndoTarget) => void
}

export function BalanceBreakdown({ cat, pendingUndos = [], onToggleUndo }: BalanceBreakdownProps) {
  const isPending = (undo?: UndoTarget) =>
    !!undo && pendingUndos.some((u) => u.type === undo.type && u.id === undo.id)
  const lines = breakdownLines(cat)
  const struck = (pending: boolean) => (pending ? 'line-through opacity-50' : '')
  const balance = cat.balance - lines.filter((l) => isPending(l.undo)).reduce((sum, l) => sum + l.cents, 0)

  // In the editor the breakdown matches the form's text size and gives each undo a
  // finger-sized target; the column is reserved on every line so amounts stay aligned.
  const editable = !!onToggleUndo
  const undoSlot = 'flex h-9 w-9 -my-1 -mr-2 shrink-0 items-center justify-center'

  return (
    <div className={`${editable ? 'text-sm' : 'text-xs'} font-mono tabular-nums`}>
      {lines.map((line) => {
        const pending = isPending(line.undo)
        return (
          <div key={line.key} className={`flex items-center justify-between gap-6 ${editable ? 'py-1' : 'py-0.5'}`}>
            <span className={`font-sans text-muted ${struck(pending)}`}>{line.label}</span>
            <span className="flex items-center gap-2">
              <span className={`${line.cents < 0 ? 'text-danger' : 'text-secondary'} ${struck(pending)}`}>{formatMoney(line.cents)}</span>
              {editable && (line.undo ? (
                <button
                  type="button"
                  title={pending ? `Keep: ${line.label}` : `Undo on save: ${line.label}`}
                  aria-label={pending ? `Keep ${line.label}` : `Undo ${line.label} on save`}
                  onClick={() => onToggleUndo(line.undo!)}
                  className={`${undoSlot} rounded-md font-sans text-lg leading-none text-muted hover:text-primary hover:bg-surface-3 active:bg-surface-3 transition-colors`}
                >
                  {pending ? '↺' : '×'}
                </button>
              ) : (
                <span className={undoSlot} />
              ))}
            </span>
          </div>
        )
      })}
      <div className={`flex items-center justify-between gap-6 border-t border-border mt-1 ${editable ? 'pt-2' : 'pt-1'}`}>
        <span className="font-sans text-primary">Balance</span>
        <span className="flex items-center gap-2">
          <span className={balance < 0 ? 'text-danger font-semibold' : 'text-primary font-semibold'}>{formatMoney(balance)}</span>
          {editable && <span className="w-9 -mr-2 shrink-0" />}
        </span>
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
