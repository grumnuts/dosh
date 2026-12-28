import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { CategoryCombobox } from '../ui/CategoryCombobox'
import { SearchableSelect } from '../ui/SearchableSelect'
import { transactionsApi, Transaction } from '../../api/transactions'
import { Account } from '../../api/accounts'

interface BulkEditModalProps {
  open: boolean
  onClose: () => void
  selectedIds: Set<number>
  transactions: Transaction[]
  accounts: Account[]
  groups: Array<{ id: number; name: string; is_income: number }>
  categories: Array<{ id: number; group_id: number; name: string }>
}

interface FieldState<T> {
  enabled: boolean
  value: T
}

export function BulkEditModal({ open, onClose, selectedIds, transactions, accounts, groups, categories }: BulkEditModalProps) {
  const qc = useQueryClient()

  const [date, setDate] = useState<FieldState<string>>({ enabled: false, value: '' })
  const [accountId, setAccountId] = useState<FieldState<string>>({ enabled: false, value: '' })
  const [payee, setPayee] = useState<FieldState<string>>({ enabled: false, value: '' })
  const [description, setDescription] = useState<FieldState<string>>({ enabled: false, value: '' })
  const [amount, setAmount] = useState<FieldState<string>>({ enabled: false, value: '' })
  // null = nothing chosen yet (leave as-is); '' = Uncategorised, as CategoryCombobox reports it
  const [categoryId, setCategoryId] = useState<FieldState<string | null>>({ enabled: false, value: null })
  const [ignoreRules, setIgnoreRules] = useState<FieldState<string>>({ enabled: false, value: '0' })

  const selectedTxs = transactions.filter((t) => selectedIds.has(t.id) && t.type === 'transaction')
  const count = selectedTxs.length

  const mutation = useMutation({
    mutationFn: async () => {
      const amountCents = amount.enabled && amount.value
        ? Math.round(parseFloat(amount.value) * 100)
        : null

      await Promise.all(
        selectedTxs.map((tx) =>
          transactionsApi.update(tx.id, {
            date: date.enabled && date.value ? date.value : tx.date,
            accountId: accountId.enabled && accountId.value ? parseInt(accountId.value, 10) : tx.account_id,
            payee: payee.enabled ? (payee.value || null) : tx.payee,
            description: description.enabled ? (description.value || null) : tx.description,
            amount: amountCents !== null ? amountCents : tx.amount,
            categoryId: categoryId.enabled && categoryId.value !== null
              ? (categoryId.value ? parseInt(categoryId.value, 10) : null)
              : tx.category_id,
            ignoreRules: ignoreRules.enabled ? ignoreRules.value === '1' : tx.ignore_rules === 1,
          }),
        ),
      )
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['transactions'] })
      qc.invalidateQueries({ queryKey: ['accounts'] })
      qc.invalidateQueries({ queryKey: ['budget'] })
      qc.invalidateQueries({ queryKey: ['reports'] })
      handleClose()
    },
  })

  const handleClose = () => {
    setDate({ enabled: false, value: '' })
    setAccountId({ enabled: false, value: '' })
    setPayee({ enabled: false, value: '' })
    setDescription({ enabled: false, value: '' })
    setAmount({ enabled: false, value: '' })
    setCategoryId({ enabled: false, value: null })
    setIgnoreRules({ enabled: false, value: '0' })
    onClose()
  }

  const anyEnabled = date.enabled || accountId.enabled || payee.enabled || description.enabled || amount.enabled || categoryId.enabled || ignoreRules.enabled

  return (
    <Modal open={open} onClose={handleClose} title={`Edit ${count} transaction${count !== 1 ? 's' : ''}`}>
      <p className="text-sm text-secondary mb-4">
        Check the fields you want to update. Unchecked fields are left as-is on each transaction.
      </p>

      <div className="space-y-3">
        {/* Date */}
        <div className="flex items-center gap-3">
          <input type="checkbox" checked={date.enabled} onChange={(e) => setDate((s) => ({ ...s, enabled: e.target.checked }))} className="w-4 h-4 accent-accent shrink-0" />
          <div className="flex-1">
            <Input
              label="Date"
              type="date"
              value={date.value}
              onChange={(e) => setDate({ enabled: true, value: e.target.value })}
              disabled={!date.enabled}
            />
          </div>
        </div>

        {/* Account */}
        <div className="flex items-center gap-3">
          <input type="checkbox" checked={accountId.enabled} onChange={(e) => setAccountId((s) => ({ ...s, enabled: e.target.checked }))} className="w-4 h-4 accent-accent shrink-0" />
          <div className="flex-1">
            <span className="text-xs font-medium text-secondary uppercase tracking-wide">Account</span>
            <SearchableSelect
              className="mt-1"
              items={accounts.map((a) => ({ id: String(a.id), label: a.name }))}
              value={accountId.value}
              onChange={(v) => setAccountId({ enabled: true, value: v })}
              allLabel="Select account…"
              disabled={!accountId.enabled}
            />
          </div>
        </div>

        {/* Payee */}
        <div className="flex items-center gap-3">
          <input type="checkbox" checked={payee.enabled} onChange={(e) => setPayee((s) => ({ ...s, enabled: e.target.checked }))} className="w-4 h-4 accent-accent shrink-0" />
          <div className="flex-1">
            <Input
              label="Payee"
              value={payee.value}
              onChange={(e) => setPayee({ enabled: true, value: e.target.value })}
              disabled={!payee.enabled}
              placeholder="Leave blank to clear"
            />
          </div>
        </div>

        {/* Description */}
        <div className="flex items-center gap-3">
          <input type="checkbox" checked={description.enabled} onChange={(e) => setDescription((s) => ({ ...s, enabled: e.target.checked }))} className="w-4 h-4 accent-accent shrink-0" />
          <div className="flex-1">
            <Input
              label="Description"
              value={description.value}
              onChange={(e) => setDescription({ enabled: true, value: e.target.value })}
              disabled={!description.enabled}
              placeholder="Leave blank to clear"
            />
          </div>
        </div>

        {/* Amount */}
        <div className="flex items-center gap-3">
          <input type="checkbox" checked={amount.enabled} onChange={(e) => setAmount((s) => ({ ...s, enabled: e.target.checked }))} className="w-4 h-4 accent-accent shrink-0" />
          <div className="flex-1">
            <Input
              label="Amount"
              type="number"
              step="0.01"
              value={amount.value}
              onChange={(e) => setAmount({ enabled: true, value: e.target.value })}
              disabled={!amount.enabled}
              hint="Negative for expenses, positive for income"
            />
          </div>
        </div>

        {/* Category */}
        <div className="flex items-center gap-3">
          <input type="checkbox" checked={categoryId.enabled} onChange={(e) => setCategoryId((s) => ({ ...s, enabled: e.target.checked }))} className="w-4 h-4 accent-accent shrink-0" />
          <div className="flex-1">
            <span className="text-xs font-medium text-secondary uppercase tracking-wide">Category</span>
            <CategoryCombobox
              className="mt-1"
              value={categoryId.value ?? 'unset'}
              onChange={(v) => setCategoryId({ enabled: true, value: v })}
              categories={categories}
              groups={groups}
              placeholder={categoryId.value === null ? 'Select category…' : 'Uncategorised'}
              disabled={!categoryId.enabled}
            />
          </div>
        </div>
        {/* Ignore rules */}
        <div className="flex items-center gap-3">
          <input type="checkbox" checked={ignoreRules.enabled} onChange={(e) => setIgnoreRules((s) => ({ ...s, enabled: e.target.checked }))} className="w-4 h-4 accent-accent shrink-0" />
          <div className="flex-1">
            <span className="text-xs font-medium text-secondary uppercase tracking-wide">Ignore Rules</span>
            <SearchableSelect
              className="mt-1"
              items={[{ id: '1', label: 'On — skip rules' }]}
              value={ignoreRules.value === '1' ? '1' : ''}
              onChange={(v) => setIgnoreRules({ enabled: true, value: v || '0' })}
              allLabel="Off — rules apply"
              disabled={!ignoreRules.enabled}
            />
          </div>
        </div>
      </div>

      {mutation.isError && (
        <p className="mt-3 text-sm text-danger">{(mutation.error as Error).message}</p>
      )}

      <div className="flex items-center justify-end gap-3 mt-5">
        <Button variant="ghost" type="button" onClick={handleClose}>Cancel</Button>
        <Button
          type="button"
          disabled={!anyEnabled}
          loading={mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          Apply to {count} transaction{count !== 1 ? 's' : ''}
        </Button>
      </div>
    </Modal>
  )
}
