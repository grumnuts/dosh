import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { budgetApi, BudgetCategory } from '../../api/budget'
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
  const showRollForward = !isRolledOut && cat.balance !== 0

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

        <div className="rounded-lg bg-surface-2 px-3 py-2">
          <BalanceBreakdown
            cat={cat}
            pendingUndos={pendingUndos}
            onToggleUndo={readonly ? undefined : togglePendingUndo}
          />
        </div>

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
