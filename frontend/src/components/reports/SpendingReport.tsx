import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { differenceInCalendarDays, format, parseISO } from 'date-fns'
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts'
import { reportsApi } from '../../api/reports'
import { settingsApi } from '../../api/settings'
import { formatMoney } from '../ui/AmountDisplay'
import { Select } from '../ui/Input'
import { useResizableCols, ResizeHandle } from '../../hooks/useResizableCols'

const DEFAULT_COL_WIDTHS = { category: 176, m01: 64, m02: 64, m03: 64, m04: 64, m05: 64, m06: 64, m07: 64, m08: 64, m09: 64, m10: 64, m11: 64, m12: 64, total: 80, weeklyAverage: 92 }

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * The weekly average only covers spending from the budget start month (setting, or the first
 * transaction's month) up to today, or to year end for past years. Returns the first included
 * month index and the week count, or null when no part of the year is covered.
 */
function averagingWindow(year: number, startMonth: string | null): { firstMonthIdx: number; weeks: number } | null {
  const today = new Date()
  const yearStart = new Date(year, 0, 1)
  const budgetStart = startMonth ? parseISO(`${startMonth}-01`) : yearStart
  const from = budgetStart > yearStart ? budgetStart : yearStart
  const yearEnd = new Date(year, 11, 31)
  const to = yearEnd < today ? yearEnd : today
  if (from.getFullYear() !== year || from > to) return null
  const days = differenceInCalendarDays(to, from) + 1
  return { firstMonthIdx: from.getMonth(), weeks: Math.max(1, days / 7) }
}

const GROUP_COLOURS = [
  '#4ade80', '#60a5fa', '#f472b6', '#fb923c', '#a78bfa',
  '#34d399', '#38bdf8', '#facc15', '#f87171', '#818cf8',
]

interface Props {
  year: string
}

export function SpendingReport({ year }: Props) {
  const { widths, onResizeStart } = useResizableCols(DEFAULT_COL_WIDTHS, 'dosh:spending-col-widths')
  const defaultMonth = String(new Date().getMonth() + 1).padStart(2, '0')
  const [selectedMonth, setSelectedMonth] = useState(defaultMonth)

  const { data, isLoading } = useQuery({
    queryKey: ['reports', 'spending', year],
    queryFn: () => reportsApi.spending(year),
  })
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: settingsApi.get })
  const { data: firstMonth } = useQuery({ queryKey: ['reports', 'first-month'], queryFn: reportsApi.firstMonth })

  if (isLoading) return <div className="py-12 text-center text-secondary">Loading...</div>
  if (!data || data.length === 0) return <div className="py-12 text-center text-secondary">No spending data for {year}.</div>

  const budgetStartMonth = settings?.budget_start_month || firstMonth?.month || null
  const avgWindow = averagingWindow(parseInt(year, 10), budgetStartMonth)
  const weeklyAverage = (months: number[]) =>
    avgWindow ? formatMoney(Math.round(months.slice(avgWindow.firstMonthIdx).reduce((s, v) => s + v, 0) / avgWindow.weeks)) : '—'
  const averageTitle = avgWindow
    ? `Average per week from ${format(new Date(parseInt(year, 10), avgWindow.firstMonthIdx, 1), 'MMM yyyy')}`
    : 'Outside the budget period'

  // Collect unique groups
  const groups = Array.from(new Map(
    data.map((r) => [r.group_name, { name: r.group_name, sort: r.group_sort }])
  ).values()).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))

  // Build chart data: one entry per month
  const monthlyTotals: Record<string, Record<string, number>> = {}
  for (const row of data) {
    const label = MONTH_LABELS[parseInt(row.month, 10) - 1]
    if (!monthlyTotals[label]) monthlyTotals[label] = {}
    monthlyTotals[label][row.group_name] = (monthlyTotals[label]?.[row.group_name] ?? 0) + row.total_cents
  }
  const chartData = MONTH_LABELS.map((label) => ({
    month: label,
    ...Object.fromEntries(groups.map((g) => [g.name, (monthlyTotals[label]?.[g.name] ?? 0) / 100])),
  }))

  // Build per-category, per-month totals for the filtered table
  type CatRow = { category: string; group: string; months: number[] }
  const catMap = new Map<string, CatRow>()
  for (const row of data) {
    const key = `${row.group_name}::${row.category}`
    if (!catMap.has(key)) catMap.set(key, { category: row.category, group: row.group_name, months: Array(12).fill(0) })
    catMap.get(key)!.months[parseInt(row.month, 10) - 1] += row.total_cents
  }

  const monthIdx = parseInt(selectedMonth, 10) - 1
  const filteredRows = Array.from(catMap.values())
    .map((r) => ({ category: r.category, group: r.group, months: r.months, amount: r.months[monthIdx] }))
    .filter((r) => r.amount > 0)
    .sort((a, b) => a.category.localeCompare(b.category, undefined, { sensitivity: 'base' }))
  const monthTotal = filteredRows.reduce((s, r) => s + r.amount, 0)
  const columnTotals = (rows: Array<{ months: number[] }>) =>
    Array.from({ length: 12 }, (_, i) => rows.reduce((s, r) => s + r.months[i], 0))

  // When viewing a past year, default to month 12 if current defaultMonth has no data
  const hasDataForSelectedMonth = filteredRows.length > 0

  return (
    <div className="space-y-6">
      <div className="card p-4">
        <ResponsiveContainer width="100%" height={240}>
          <BarChart data={chartData} margin={{ top: 4, right: 8, left: 8, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
            <XAxis dataKey="month" tick={{ fill: '#6b7280', fontSize: 12 }} axisLine={false} tickLine={false} />
            <YAxis
              tick={{ fill: '#6b7280', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v) => `$${v}`}
              width={55}
            />
            <Tooltip
              contentStyle={{ backgroundColor: '#1c1c1c', border: '1px solid #374151', borderRadius: 6 }}
              labelStyle={{ color: '#e5e7eb' }}
              formatter={(value) => [formatMoney(Math.round((value as number) * 100)), '']}
            />
            <Legend wrapperStyle={{ color: '#9ca3af', fontSize: 12 }} />
            {groups.map((g, i) => (
              <Bar key={g.name} dataKey={g.name} stackId="a" fill={GROUP_COLOURS[i % GROUP_COLOURS.length]} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Mobile: month selector + single-month breakdown */}
      <div className="sm:hidden space-y-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-secondary">Breakdown</p>
          <div className="w-28">
            <Select value={selectedMonth} onChange={(e) => setSelectedMonth(e.target.value)}>
              {MONTH_LABELS.map((label, i) => (
                <option key={i} value={String(i + 1).padStart(2, '0')}>{label}</option>
              ))}
            </Select>
          </div>
        </div>

        {hasDataForSelectedMonth ? (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left border-b border-border">
                <th className="pb-2 pr-4 text-secondary font-medium">Category</th>
                <th className="pb-2 text-right text-secondary font-medium">Amount</th>
                <th className="pb-2 pl-3 text-right text-secondary font-medium" title={averageTitle}>Avg/wk</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredRows.map((r) => (
                <tr key={`${r.group}::${r.category}`} className="hover:bg-surface-2">
                  <td className="py-1.5 pr-4 text-primary">{r.category}</td>
                  <td className="py-1.5 text-right text-secondary tabular-nums">{formatMoney(r.amount)}</td>
                  <td className="py-1.5 pl-3 text-right text-secondary tabular-nums">{weeklyAverage(r.months)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-border font-semibold">
                <td className="py-2 text-primary">Total</td>
                <td className="py-2 text-right text-accent tabular-nums">{formatMoney(monthTotal)}</td>
                <td className="py-2 pl-3 text-right text-accent tabular-nums">{weeklyAverage(columnTotals(filteredRows))}</td>
              </tr>
            </tfoot>
          </table>
        ) : (
          <p className="py-6 text-center text-secondary text-sm">No spending in {MONTH_LABELS[monthIdx]}.</p>
        )}
      </div>

      {/* Desktop: full 12-month table */}
      <div className="hidden sm:block overflow-x-auto">
        <table className="min-w-[1000px] w-full text-sm md:table-fixed">
          <thead>
            <tr className="text-left border-b border-border">
              <th className="pb-2 pr-4 text-secondary font-medium relative" style={{ width: widths.category }}>Category<ResizeHandle onMouseDown={(e) => onResizeStart('category', e)} /></th>
              {MONTH_LABELS.map((m, i) => {
                const key = `m${String(i + 1).padStart(2, '0')}` as keyof typeof widths
                return (
                  <th key={m} className="pb-2 px-1 text-right text-secondary font-medium relative" style={{ width: widths[key] }}>
                    {m}<ResizeHandle onMouseDown={(e) => onResizeStart(key, e)} />
                  </th>
                )
              })}
              <th className="pb-2 pl-2 text-right text-secondary font-medium relative" style={{ width: widths.total }}>Total<ResizeHandle onMouseDown={(e) => onResizeStart('total', e)} /></th>
              <th className="pb-2 pl-2 text-right text-secondary font-medium relative" style={{ width: widths.weeklyAverage }} title={averageTitle}>Avg/wk<ResizeHandle onMouseDown={(e) => onResizeStart('weeklyAverage', e)} /></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {Array.from(catMap.values())
              .sort((a, b) => a.category.localeCompare(b.category, undefined, { sensitivity: 'base' }))
              .map((r) => {
                const total = r.months.reduce((s, v) => s + v, 0)
                return (
                  <tr key={`${r.group}::${r.category}`} className="hover:bg-surface-2">
                    <td className="py-1.5 pr-4 text-primary truncate max-w-[176px]">{r.category}</td>
                    {r.months.map((v, i) => (
                      <td key={i} className="py-1.5 px-1 text-right text-secondary tabular-nums">
                        {v > 0 ? formatMoney(v) : <span className="text-muted">–</span>}
                      </td>
                    ))}
                    <td className="py-1.5 pl-2 text-right font-medium text-primary tabular-nums">{formatMoney(total)}</td>
                    <td className="py-1.5 pl-2 text-right text-secondary tabular-nums">{weeklyAverage(r.months)}</td>
                  </tr>
                )
              })}
          </tbody>
          <tfoot>
            <tr className="border-t border-border font-semibold">
              <td className="py-2 pr-4 text-primary">Total</td>
              {Array(12).fill(0).map((_, i) => {
                const total = Array.from(catMap.values()).reduce((s, r) => s + r.months[i], 0)
                return (
                  <td key={i} className="py-2 px-1 text-right text-primary tabular-nums">
                    {total > 0 ? formatMoney(total) : <span className="text-muted">–</span>}
                  </td>
                )
              })}
              <td className="py-2 pl-2 text-right text-accent tabular-nums">
                {formatMoney(Array.from(catMap.values()).reduce((s, r) => s + r.months.reduce((a, v) => a + v, 0), 0))}
              </td>
              <td className="py-2 pl-2 text-right text-accent tabular-nums">
                {weeklyAverage(columnTotals(Array.from(catMap.values())))}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}
