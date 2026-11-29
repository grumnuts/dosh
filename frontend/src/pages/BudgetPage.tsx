import { useState, useCallback, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { parseISO, addDays, getISOWeek, getISOWeekYear } from 'date-fns'
import { useWeek } from '../hooks/useWeek'
import { budgetApi } from '../api/budget'
import { accountsApi } from '../api/accounts'
import { settingsApi } from '../api/settings'
import { formatAppDateRange, normalizeDateFormat } from '../utils/dateFormat'
import { BudgetTable } from '../components/budget/BudgetTable'
import { Button } from '../components/ui/Button'
import { GroupModal } from '../components/budget/GroupModal'
import { CategoryModal } from '../components/budget/CategoryModal'
import { Modal } from '../components/ui/Modal'
import { useSwipe } from '../hooks/useSwipe'
import { useAuth } from '../hooks/useAuth'
import { useLocalStorageBool } from '../hooks/useLocalStorageBool'

export function BudgetPage() {
  const { isReadonly } = useAuth()
  const [fabOpen, setFabOpen] = useState(false)
  const [addGroupOpen, setAddGroupOpen] = useState(false)
  const [addIncomeGroupOpen, setAddIncomeGroupOpen] = useState(false)
  const [groupPickerOpen, setGroupPickerOpen] = useState(false)
  const [showHidden, setShowHidden] = useLocalStorageBool('dosh:budget-show-hidden-categories', false)
  const [addCatState, setAddCatState] = useState<{ groupId: number; groupName: string; isIncome: boolean } | null>(null)

  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: settingsApi.get })
  const weekStartsOn: 0 | 1 = settings?.week_start_day === '1' ? 1 : 0
  const dateFormat = normalizeDateFormat(settings?.date_format)
  const { weekStart, goNext, goPrev, goToday, isCurrentWeek } = useWeek(weekStartsOn)
  const slideDir = useRef<'left' | 'right'>('left')

  const handleNext = useCallback(() => {
    slideDir.current = 'left'
    goNext()
  }, [goNext])

  const handlePrev = useCallback(() => {
    slideDir.current = 'right'
    goPrev()
  }, [goPrev])

  const { data: budgetData, isLoading, error } = useQuery({
    queryKey: ['budget', weekStart, showHidden],
    queryFn: () => budgetApi.getWeek(weekStart, showHidden),
  })

  const { data: accounts } = useQuery({
    queryKey: ['accounts'],
    queryFn: () => accountsApi.list(),
  })

  const parsedStart = weekStart ? parseISO(weekStart) : null
  const parsedEnd = parsedStart ? addDays(parsedStart, 6) : null
  const isoWeekReference = parsedStart ? addDays(parsedStart, weekStartsOn === 0 ? 4 : 3) : null
  const weekNumber = isoWeekReference ? getISOWeek(isoWeekReference) : null
  const weekYear = isoWeekReference ? String(getISOWeekYear(isoWeekReference)) : ''
  const weekRange = parsedStart && parsedEnd
    ? formatAppDateRange(parsedStart, parsedEnd, dateFormat)
    : ''

  const weekNav = (
    <div className="flex items-center gap-2">
      {/* Desktop: keep Today button */}
      {!isCurrentWeek && (
        <Button variant="outline" size="sm" onClick={goToday} className="hidden md:inline-flex">
          Today
        </Button>
      )}
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="sm" onClick={handlePrev} aria-label="Previous week">
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </Button>
        <button
          className={`text-center px-2 min-w-[90px] rounded-lg py-1 transition-colors ${!isCurrentWeek ? 'cursor-pointer hover:bg-surface-2' : 'cursor-default'}`}
          onClick={!isCurrentWeek ? goToday : undefined}
          aria-label={!isCurrentWeek ? 'Go to current week' : undefined}
        >
          <p className={`text-sm font-semibold leading-tight ${isCurrentWeek ? 'text-accent' : 'text-primary'}`}>Week {weekNumber}</p>
          <p className="text-xs text-muted leading-tight hidden md:block">{weekYear}</p>
          <p className="text-xs text-secondary leading-tight">{weekRange}</p>
        </button>
        <Button variant="ghost" size="sm" onClick={handleNext} aria-label="Next week">
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </Button>
      </div>
    </div>
  )

  const expenseGroups = budgetData?.groups ?? []
  const incomeGroups = budgetData?.incomeGroups ?? []
  const swipe = useSwipe(handleNext, handlePrev)

  return (
    <>
      {/* Mobile FAB — hidden for read-only users */}
      <div className={`md:hidden ${isReadonly ? 'hidden' : ''}`}>
        {/* Backdrop */}
        {fabOpen && (
          <div className="fixed inset-0 z-30 bg-black/50" onClick={() => setFabOpen(false)} />
        )}

        {/* Speed dial options */}
        <div className={`fixed bottom-40 right-4 z-40 flex flex-col items-end gap-3 ${fabOpen ? '' : 'pointer-events-none'}`}>
          {[
            { label: 'Add Group', action: () => { setFabOpen(false); setAddGroupOpen(true) }, path: 'M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10' },
            { label: 'Add Income Group', action: () => { setFabOpen(false); setAddIncomeGroupOpen(true) }, path: 'M12 19V5m-7 7l7-7 7 7' },
            { label: 'Add Category', action: () => { setFabOpen(false); setGroupPickerOpen(true) }, path: 'M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A2 2 0 013 12V7a2 2 0 012-2z' },
          ].map(({ label, action, path }, i, arr) => (
            <button
              key={label}
              className={`flex items-center gap-2 transition-all duration-150 ${fabOpen ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 translate-y-20 scale-75'}`}
              style={{ transitionDelay: `${(fabOpen ? (arr.length - 1 - i) : i) * 35}ms` }}
              onClick={action}
            >
              <span className="bg-surface-2 text-primary text-sm px-3 py-1.5 rounded-lg shadow">{label}</span>
              <div className="w-12 h-12 rounded-full bg-surface-2 flex items-center justify-center shadow mx-1">
                <svg className="w-6 h-6 text-accent" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={path} />
                </svg>
              </div>
            </button>
          ))}
        </div>

        {/* FAB */}
        <button
          className="fixed bottom-24 right-4 z-40 w-14 h-14 rounded-full bg-gradient-to-br from-accent to-accent-dim text-white flex items-center justify-center transition-transform shadow-[0_4px_14px_rgba(74,222,128,0.4)]"
          style={{ transform: fabOpen ? 'rotate(45deg)' : 'rotate(0deg)' }}
          onClick={() => setFabOpen((o) => !o)}
          aria-label="Add"
        >
          <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
        </button>
      </div>

      {/* Group picker */}
      <Modal open={groupPickerOpen} onClose={() => setGroupPickerOpen(false)} title="Select Group">
        <div className="space-y-1 py-1">
          {expenseGroups.length > 0 && <p className="px-3 pt-2 text-xs font-medium uppercase text-muted">Spending</p>}
          {expenseGroups.map((g) => (
            <button
              key={g.id}
              className="w-full text-left px-3 py-3 rounded-lg text-sm text-primary hover:bg-surface-2 transition-colors"
              onClick={() => { setGroupPickerOpen(false); setAddCatState({ groupId: g.id, groupName: g.name, isIncome: false }) }}
            >
              {g.name}
            </button>
          ))}
          {incomeGroups.length > 0 && <p className="px-3 pt-3 text-xs font-medium uppercase text-muted">Income</p>}
          {incomeGroups.map((g) => (
            <button
              key={g.id}
              className="w-full text-left px-3 py-3 rounded-lg text-sm text-primary hover:bg-surface-2 transition-colors"
              onClick={() => { setGroupPickerOpen(false); setAddCatState({ groupId: g.id, groupName: g.name, isIncome: true }) }}
            >
              {g.name}
            </button>
          ))}
        </div>
      </Modal>

      {/* Modals */}
      <GroupModal open={addGroupOpen} onClose={() => setAddGroupOpen(false)} />
      <GroupModal open={addIncomeGroupOpen} onClose={() => setAddIncomeGroupOpen(false)} isIncome />
      {addCatState && (
        <CategoryModal
          open={!!addCatState}
          onClose={() => setAddCatState(null)}
          groupId={addCatState.groupId}
          groupName={addCatState.groupName}
          weekStart={weekStart}
          isIncomeGroup={addCatState.isIncome}
        />
      )}

      {/* Mobile bottom week nav bar */}
      <div className="md:hidden fixed bottom-20 left-0 right-0 z-30 bg-surface border-t border-border flex items-center justify-center px-4 py-2" style={{ transform: 'translateZ(0)' }}>
        {weekNav}
      </div>

      <div className="max-w-7xl mx-auto px-4 pt-4 pb-28 md:py-6 md:pb-6 md:space-y-5 md:px-6" {...swipe}>
        {/* Mobile title */}
        <div className="md:hidden flex items-center justify-between mb-3">
          <h1 className="text-xl font-bold text-primary">Budget</h1>
          <button
            type="button"
            role="switch"
            aria-checked={showHidden}
            onClick={() => setShowHidden(!showHidden)}
            className="flex items-center gap-2 text-xs text-secondary"
          >
            <span>Show archived</span>
            <span className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${showHidden ? 'bg-accent' : 'bg-surface-3'}`}>
              <span className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${showHidden ? 'translate-x-4' : 'translate-x-0.5'}`} />
            </span>
          </button>
        </div>

        {/* Desktop header */}
        <div className="hidden md:flex flex-row items-center gap-3">
          <h1 className="text-xl font-bold text-primary flex-1">Budget</h1>
          <button
            type="button"
            role="switch"
            aria-checked={showHidden}
            onClick={() => setShowHidden(!showHidden)}
            className="flex items-center gap-2 text-xs text-secondary hover:text-primary transition-colors"
          >
            <span>Show archived</span>
            <span className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${showHidden ? 'bg-accent' : 'bg-surface-3'}`}>
              <span className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${showHidden ? 'translate-x-4' : 'translate-x-0.5'}`} />
            </span>
          </button>
          {weekNav}
        </div>

        {/* Content — keyed on weekStart so it remounts (and re-animates) on each week change */}
        <div
          key={weekStart}
          className={slideDir.current === 'left' ? 'slide-in-from-right' : 'slide-in-from-left'}
        >
          {isLoading && (
            <div className="text-center py-16 text-secondary">Loading budget...</div>
          )}

          {error && (
            <div className="card p-6 text-center text-danger">
              Failed to load budget data.
            </div>
          )}

          {budgetData && accounts && (
            <BudgetTable data={budgetData} accounts={accounts} />
          )}
        </div>
      </div>
    </>
  )
}
