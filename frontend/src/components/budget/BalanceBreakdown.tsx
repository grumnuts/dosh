import { useState, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { format, parseISO } from 'date-fns'
import { BudgetCategory } from '../../api/budget'
import { formatMoney } from '../ui/AmountDisplay'

type BreakdownCategory = Pick<
  BudgetCategory,
  'budgetedAmount' | 'spent' | 'covers' | 'coversGiven' | 'sweeps' | 'sweepIns' | 'rolledInFrom' | 'rolledOut' | 'balance'
>

export function formatWeekOf(weekStart: string): string {
  return `wk of ${format(parseISO(weekStart), 'd MMM')}`
}

/** Prefixes positive amounts with "+" (negatives already carry "-"). */
export function formatSignedMoney(cents: number): string {
  return `${cents > 0 ? '+' : ''}${formatMoney(cents)}`
}

/** Each line is its signed effect on the balance, so the lines always sum to cat.balance. */
function breakdownLines(cat: BreakdownCategory): Array<{ label: string; cents: number }> {
  const lines = [
    { label: 'Budgeted', cents: cat.budgetedAmount },
    { label: 'Spent', cents: -cat.spent },
    { label: 'Covered', cents: cat.covers },
    { label: 'Covering others', cents: -cat.coversGiven },
    { label: 'Swept out', cents: -cat.sweeps },
    { label: 'Swept in', cents: cat.sweepIns },
    ...cat.rolledInFrom.map((r) => ({ label: `Rolled in (${formatWeekOf(r.sourceWeekStart)})`, cents: r.amount })),
    { label: 'Rolled forward', cents: -cat.rolledOut },
  ]
  return lines.filter((l) => l.cents !== 0)
}

export function BalanceBreakdown({ cat }: { cat: BreakdownCategory }) {
  return (
    <div className="text-xs font-mono tabular-nums">
      {breakdownLines(cat).map((line) => (
        <div key={line.label} className="flex justify-between gap-6 py-0.5">
          <span className="font-sans text-muted">{line.label}</span>
          <span className={line.cents < 0 ? 'text-danger' : 'text-secondary'}>{formatMoney(line.cents)}</span>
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
