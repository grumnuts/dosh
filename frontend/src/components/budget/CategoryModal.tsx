import { useEffect, useState } from 'react'
import { ConfirmModal } from '../ui/ConfirmModal'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { Input, Select, Textarea } from '../ui/Input'
import { budgetApi, CategoryInput } from '../../api/budget'

const schema = z.object({
  name: z.string().min(1, 'Required'),
  ticker: z.string().optional(),
  budgetedAmount: z.string().refine((v) => !isNaN(parseFloat(v)) && parseFloat(v) >= 0, 'Must be a positive number'),
  period: z.enum(['weekly', 'fortnightly', 'monthly', 'quarterly', 'annually']),
  notes: z.string().optional(),
  isUnlisted: z.boolean().optional().default(false),
})

type FormData = z.infer<typeof schema>

interface CategoryProp {
  id: number
  name: string
  ticker?: string | null
  period: 'weekly' | 'fortnightly' | 'monthly' | 'quarterly' | 'annually'
  budgetedAmount: number
  notes: string | null
  catchUp: boolean
  isInvestment: boolean
  isUnlisted?: boolean
  isOverspent?: boolean
}

interface Props {
  open: boolean
  onClose: () => void
  /** Called instead of onClose after the category is deleted */
  onDeleted?: () => void
  groupId: number
  groupName: string
  weekStart?: string
  isIncomeGroup?: boolean
  isAccountLinkedCategory?: boolean
  linkedAccountType?: 'debt' | 'savings'
  isInvestmentGroup?: boolean
  category?: CategoryProp | null
}

function getPeriodStart(weekStart: string, period: string): string {
  const d = new Date(weekStart + 'T00:00:00Z')
  switch (period) {
    case 'monthly':
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`
    case 'quarterly': {
      const qMonth = Math.floor(d.getUTCMonth() / 3) * 3
      return `${d.getUTCFullYear()}-${String(qMonth + 1).padStart(2, '0')}-01`
    }
    case 'annually':
      return `${d.getUTCFullYear()}-01-01`
    default:
      return weekStart
  }
}

export function CategoryModal({ open, onClose, onDeleted, groupId, groupName, weekStart = '', isIncomeGroup, isAccountLinkedCategory, linkedAccountType, isInvestmentGroup, category }: Props) {
  const qc = useQueryClient()
  const isEdit = !!category
  const [selectedGroupId, setSelectedGroupId] = useState(groupId)

  const { data: allGroups } = useQuery({
    queryKey: ['budget-groups'],
    queryFn: budgetApi.getGroups,
    enabled: isEdit && !isAccountLinkedCategory && !isInvestmentGroup,
  })
  const moveableGroups = allGroups?.filter((g) =>
    isIncomeGroup ? g.is_income === 1 : (g.is_income === 0 && g.is_debt === 0 && g.is_savings === 0 && g.is_investments === 0)
  ) ?? []

  const { register, handleSubmit, reset, watch, setValue, formState: { errors } } = useForm<z.input<typeof schema>, unknown, FormData>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: '',
      ticker: '',
      budgetedAmount: '0.00',
      period: 'weekly',
      notes: '',
      isUnlisted: false,
    },
  })

  const selectedPeriod = watch('period')
  const isMidPeriod = getPeriodStart(weekStart, selectedPeriod) < weekStart
  const showCatchupToggle = isMidPeriod && !isIncomeGroup && !isAccountLinkedCategory

  const [catchUp, setCatchUp] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const showGroupSelect = isEdit && !isAccountLinkedCategory && !isInvestmentGroup && moveableGroups.length > 1

  useEffect(() => {
    if (open) {
      setSelectedGroupId(groupId)
      if (category) {
        setCatchUp(category.catchUp)
        reset({
          name: category.name,
          ticker: category.ticker ?? '',
          budgetedAmount: (category.budgetedAmount / 100).toFixed(2),
          period: category.period,
          notes: category.notes ?? '',
          isUnlisted: !!category.isUnlisted,
        })
      } else {
        setCatchUp(false)
        reset({ name: '', ticker: '', budgetedAmount: '0.00', period: 'weekly', notes: '', isUnlisted: false })
      }
    }
  }, [open, category, groupId, reset])

  const mutation = useMutation({
    mutationFn: async (data: CategoryInput): Promise<{ id: number }> => {
      if (isEdit) {
        await budgetApi.updateCategory(category!.id, data)
        return { id: category!.id }
      }
      return budgetApi.createCategory(data)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['budget'] })
      onClose()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: () => budgetApi.deleteCategory(category!.id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['budget'] })
      if (onDeleted) onDeleted()
      else onClose()
    },
  })

  const onSubmit = (data: FormData) => {
    mutation.mutate({
      groupId: selectedGroupId,
      name: data.name,
      budgetedAmount: Math.round(parseFloat(data.budgetedAmount) * 100),
      period: data.period,
      notes: data.notes || null,
      catchUp,
      catchUpWeekStart: catchUp ? weekStart : undefined,
      effectiveWeekStart: isEdit ? weekStart : undefined,
      isInvestment: !!isInvestmentGroup,
      isUnlisted: !!data.isUnlisted,
      ticker: isInvestmentGroup ? (data.ticker?.toUpperCase().trim() || null) : null,
    })
  }

  return (
    <Modal open={open} onClose={onClose} title={isEdit ? 'Edit Category' : (isInvestmentGroup ? 'Add Investment' : 'Add Category')}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        {!showGroupSelect && <p className="text-xs text-muted">Group: {groupName}</p>}

        {isAccountLinkedCategory ? (
          <div>
            <p className="text-xs text-muted mb-1">Name</p>
            <p className="text-sm text-primary">{category?.name}</p>
            <p className="text-xs text-muted mt-1">
              {linkedAccountType
                ? `Name is controlled by the linked ${linkedAccountType} account.`
                : 'Name is controlled by the linked account.'}
            </p>
          </div>
        ) : (
          <Input label="Name" {...register('name')} error={errors.name?.message} />
        )}

        {showGroupSelect && (
          <Select
            label="Group"
            value={selectedGroupId}
            onChange={(e) => setSelectedGroupId(Number(e.target.value))}
          >
            {moveableGroups.map((g) => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </Select>
        )}

        {isInvestmentGroup && (
          <Input
            label="Ticker"
            placeholder="e.g. VAS.AX"
            {...register('ticker')}
            className="uppercase"
          />
        )}

        <div className={`grid gap-3 ${isIncomeGroup ? '' : 'grid-cols-2'}`}>
          {!isIncomeGroup && (
            <Input
              label="Budget Amount ($)"
              type="number"
              step="0.01"
              min="0"
              {...register('budgetedAmount')}
              error={errors.budgetedAmount?.message}
            />
          )}
          <Select label="Period" {...register('period')}>
            <option value="weekly">Weekly</option>
            <option value="fortnightly">Fortnightly</option>
            <option value="monthly">Monthly</option>
            <option value="quarterly">Quarterly</option>
            <option value="annually">Annually</option>
          </Select>
        </div>

        <Textarea label="Notes (optional)" {...register('notes')} />

        {!isAccountLinkedCategory && (
          <div className="flex items-start justify-between gap-4 p-3 rounded-lg bg-surface-2 border border-border">
            <div>
              <div className="text-sm font-medium text-primary">Archive category</div>
              <p className="text-xs text-muted mt-0.5 leading-relaxed">
                Remove it from the budget page and from new transaction category dropdowns while keeping its history visible in reports.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={watch('isUnlisted')}
              onClick={() => setValue('isUnlisted', !watch('isUnlisted'))}
              className={`relative shrink-0 mt-0.5 w-10 h-6 rounded-full transition-colors focus:outline-none ${watch('isUnlisted') ? 'bg-accent' : 'bg-surface-3'}`}
            >
              <span className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white transition-transform ${watch('isUnlisted') ? 'translate-x-4' : 'translate-x-0'}`} />
            </button>
          </div>
        )}

        {showCatchupToggle && (
          <div className="flex items-start justify-between gap-4 p-3 rounded-lg bg-surface-2 border border-border">
            <div>
              <div className="text-sm font-medium text-primary">Catch Up</div>
              <p className="text-xs text-muted mt-0.5 leading-relaxed">
                Sets a higher weekly amount to cover the full budgeted amount by the end of the {selectedPeriod === 'monthly' ? 'month' : selectedPeriod === 'quarterly' ? 'quarter' : 'year'}.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={catchUp}
              onClick={() => setCatchUp((v) => !v)}
              className={`relative shrink-0 mt-0.5 w-10 h-6 rounded-full transition-colors focus:outline-none ${catchUp ? 'bg-accent' : 'bg-surface-3'}`}
            >
              <span className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white transition-transform ${catchUp ? 'translate-x-4' : 'translate-x-0'}`} />
            </button>
          </div>
        )}

        {mutation.isError && (
          <p className="text-sm text-danger">{(mutation.error as Error).message}</p>
        )}

        <div className="flex flex-col gap-3 pt-2">
          <div className="flex items-center gap-3 pt-2">
            {isEdit && !isAccountLinkedCategory && (
              <Button type="button" variant="danger" onClick={() => setConfirmDelete(true)}>
                Delete
              </Button>
            )}
            <div className="flex gap-3 ml-auto">
              <Button variant="ghost" type="button" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" loading={mutation.isPending}>
                {isEdit ? 'Save' : 'Add Category'}
              </Button>
            </div>
          </div>
        </div>
        <ConfirmModal
          open={confirmDelete}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => { deleteMutation.mutate(); setConfirmDelete(false) }}
          title="Delete Category"
          message={`Are you sure you want to delete "${category?.name}"? This cannot be undone.`}
          loading={deleteMutation.isPending}
        />
      </form>
    </Modal>
  )
}
