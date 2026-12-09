import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { Amount } from '../ui/AmountDisplay'
import { budgetApi, BudgetCategory } from '../../api/budget'
import { transactionsApi, Transaction } from '../../api/transactions'
import { settingsApi } from '../../api/settings'
import { formatAppDate, formatAppDateRange, normalizeDateFormat } from '../../utils/dateFormat'
import { BalanceBreakdown, UndoTarget, CoverIcon, SweepIcon, RollForwardIcon } from './BalanceBreakdown'

const PERIOD_NAMES: Record<BudgetCategory['period'], string> = {
  weekly: 'Weekly',
  fortnightly: 'Fortnightly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  annually: 'Annually',
}

interface Props {
  open: boolean
  onClose: () => void
  cat: BudgetCategory
  groupName: string
  readonly: boolean
  onEdit: () => void
  onCover: () => void
  onSweep: () => void
  onRollForward: () => void
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 border-b border-border/50 last:border-b-0">
      <span className="text-sm text-muted shrink-0">{label}</span>
      <span className="text-sm text-primary text-right whitespace-pre-wrap break-words">{children}</span>
    </div>
  )
}

function categoryAmount(t: Transaction, categoryId: number): number {
  if (t.splits.length === 0) return t.amount
  return t.splits.filter((s) => s.category_id === categoryId).reduce((sum, s) => sum + s.amount, 0)
}

function CategoryTransactions({ cat }: { cat: BudgetCategory }) {
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: settingsApi.get })
  const dateFormat = normalizeDateFormat(settings?.date_format)
  const { data, isLoading } = useQuery({
    queryKey: ['transactions', 'category', cat.id, cat.periodStart, cat.periodEnd],
    queryFn: () => transactionsApi.list({
      categoryId: cat.id,
      startDate: cat.periodStart,
      endDate: cat.periodEnd,
      limit: 500,
    }),
  })

  const items = (data?.items ?? []).filter((t) => t.type === 'transaction' || t.type === 'transfer')

  return (
    <div>
      <div className="flex items-baseline justify-between mb-2">
        <h3 className="text-xs font-medium text-secondary uppercase tracking-wide">Transactions</h3>
        <span className="text-xs text-muted">{formatAppDateRange(cat.periodStart, cat.periodEnd, dateFormat)}</span>
      </div>
      {isLoading ? (
        <p className="text-sm text-muted py-2">Loading…</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted py-2">No transactions this period.</p>
      ) : (
        <div className="-mx-3 max-h-64 overflow-y-auto rounded-lg bg-surface-2 divide-y divide-border/50">
          {items.map((t) => (
            <div key={t.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <p className="text-sm text-primary truncate">{t.payee || t.description || '—'}</p>
                <p className="text-xs text-muted truncate">
                  {formatAppDate(t.date, dateFormat)} · {t.account_name}{t.splits.length > 0 && ' · Split'}{t.type === 'transfer' && ' · Transfer'}
                </p>
              </div>
              <Amount cents={categoryAmount(t, cat.id)} className="text-sm shrink-0" />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function CategoryDetailsModal({ open, onClose, cat, groupName, readonly, onEdit, onCover, onSweep, onRollForward }: Props) {
  const qc = useQueryClient()
  const [pendingUndos, setPendingUndos] = useState<UndoTarget[]>([])

  useEffect(() => {
    if (open) setPendingUndos([])
  }, [open])

  const togglePendingUndo = (target: UndoTarget) =>
    setPendingUndos((current) =>
      current.some((u) => u.type === target.type && u.id === target.id)
        ? current.filter((u) => !(u.type === target.type && u.id === target.id))
        : [...current, target])

  const applyUndos = useMutation({
    mutationFn: async () => {
      for (const undo of pendingUndos) {
        if (undo.type === 'cover') await budgetApi.undoCover(undo.id)
        else if (undo.type === 'sweep') await budgetApi.undoSweep(undo.id)
        else await budgetApi.undoRollover(undo.id)
      }
    },
    // Refresh even on failure: earlier undos in the list may already have applied
    onSettled: () => {
      setPendingUndos([])
      qc.invalidateQueries({ queryKey: ['budget'] })
      qc.invalidateQueries({ queryKey: ['transactions'] })
      qc.invalidateQueries({ queryKey: ['reports'] })
      qc.invalidateQueries({ queryKey: ['accounts'] })
    },
  })

  const isRolledOut = cat.rolloverIdOut !== null
  const showCover = cat.isOverspent
  const showSweep = !isRolledOut && cat.balance > 0
  const showRollForward = cat.balance !== 0

  return (
    <Modal open={open} onClose={onClose} title={cat.name}>
      <div className="space-y-4">
        <div>
          <DetailRow label="Group">{groupName}</DetailRow>
          <DetailRow label="Period">{PERIOD_NAMES[cat.period]}</DetailRow>
          {cat.notes && <DetailRow label="Notes">{cat.notes}</DetailRow>}
          {cat.isUnlisted && (
            <DetailRow label="Status">
              <span className="px-1.5 py-0.5 rounded bg-surface-3 text-xs text-muted uppercase tracking-wide">Archived</span>
            </DetailRow>
          )}
        </div>

        <div className="-mx-3 rounded-lg bg-surface-2 px-3 py-2">
          <BalanceBreakdown
            cat={cat}
            pendingUndos={pendingUndos}
            onToggleUndo={readonly ? undefined : togglePendingUndo}
          />
        </div>

        {open && <CategoryTransactions cat={cat} />}

        {applyUndos.isError && (
          <p className="text-sm text-danger">{(applyUndos.error as Error).message}</p>
        )}

        {!readonly && (showCover || showSweep || showRollForward) && (
          <div className="flex justify-center gap-2 sm:hidden">
            {showCover && (
              <Button type="button" variant="outline" className="flex-1" onClick={onCover}>
                <span className="text-danger"><CoverIcon size={14} /></span>
                Cover
              </Button>
            )}
            {showSweep && (
              <Button type="button" variant="outline" className="flex-1" onClick={onSweep}>
                <span className="text-accent"><SweepIcon size={14} /></span>
                Sweep
              </Button>
            )}
            {showRollForward && (
              <Button type="button" variant="outline" className="flex-1" onClick={onRollForward}>
                <span className="text-blue-400"><RollForwardIcon size={14} /></span>
                Roll Forward
              </Button>
            )}
          </div>
        )}

        <div className="flex items-center gap-3 pt-2">
          {!readonly && (
            <Button type="button" variant="warning" onClick={onEdit}>
              Edit
            </Button>
          )}
          <div className="flex gap-3 ml-auto">
            <Button type="button" variant="ghost" onClick={onClose}>
              Close
            </Button>
            {!readonly && pendingUndos.length > 0 && (
              <Button type="button" onClick={() => applyUndos.mutate()} loading={applyUndos.isPending}>
                Save
              </Button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}
