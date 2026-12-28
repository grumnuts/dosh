# Release Notes

## Unreleased

---

## v1.19.0 — 2026-12-28

### New Features
- Two-factor authentication: turn it on in Settings to be asked for a code from an authenticator app when signing in. You also get 10 recovery codes, each of which works once.
- Users: admins can require two-factor authentication for a user. They are signed out, and must set it up at their next sign-in before they can use Dosh. Admins can also reset it for someone who has lost their authenticator.
- If the only admin is locked out, run `docker exec <container> node dist/scripts/resetMfa.js <username>`. Changing `SECRET_KEY` makes saved authenticators stop working; recovery codes and this command still do.

### Enhancements
- Ledger: the account, category and ignore rules menus in the bulk editor are now searchable and match the rest of the app.

### Bug Fixes
- Read-only users no longer see edit controls between signing in and the next page refresh.
- Security: updated `papaparse`, `semver` and `es-toolkit` to versions without known vulnerabilities.

---

## v1.18.0 — 2026-12-09

### New Features
- Transfers: a transfer can now be categorised against an expense category. Money transferred in adds to the category's balance and money transferred out takes from it, so spending funded from a savings account (e.g. a holiday) can be balanced by categorising the transfer from savings. Only the categorised leg counts — when adding a transfer, choose whether the category applies to the from or to account. Categorised transfers appear in the category's balance breakdown and details, and don't count as spending in reports.

### Enhancements
- Performance: new database indexes and SQLite tuning make the budget page, account ledgers and the duplicates filter much faster on large histories. On a 43,000-transaction test database, an account's ledger went from about 90 seconds to under 0.3 seconds, and the duplicates filter from over 3 minutes to 43 ms.
- Performance: the app downloads about a third as much on first load (pages are split, responses are compressed, and built files are cached by the browser), ledger search waits for you to stop typing, reports only read the year they show, and the transaction form no longer loads data while closed.
- Ledger: removed the running balance column. It didn't match bank balances because same-day transactions aren't in the bank's order, and it was costly to calculate.
- Transfers: the Payee field is gone when adding or editing a transfer. Each leg's payee is now set automatically to the account on the other side (the account money went to, or came from), and is kept up to date when the transfer is edited.
- Budget: a category's spent amount is only shown in red when the category is actually overspent. Spending covered by a categorised transfer, cover or rollover no longer shows red.
- Reports: the Portfolio Breakdown now lists assets by their share of the portfolio, highest first, instead of alphabetically.

### Bug Fixes
- Budget: the Emergency savings account created by the setup wizard now gets its linked Savings budget category, like savings accounts added from the Ledger. Existing installs missing it get it added automatically.
- Security: failed logins are now throttled (10 per IP and 50 per username per 15 minutes), and logging in with an unknown username takes as long as a wrong password, so usernames can't be discovered by timing.
- Security: first-run setup can no longer create more than one admin when several setup requests arrive together.
- Security: forwarded client IP and protocol headers are only trusted from loopback and private-network proxies by default. Set `TRUST_PROXY` if your reverse proxy connects from elsewhere.
- Security: list endpoints no longer accept a negative `limit` to bypass the page size cap.
- Security: sessions are now stored hashed with `SECRET_KEY`, so a copied database or backup can't be used to sign in. **Everyone will need to sign in again once after upgrading**, and changing `SECRET_KEY` now signs everyone out.
- Security: changing your own password now requires your current password.
- Security: added security headers (Content-Security-Policy, X-Frame-Options, nosniff), and state-changing requests from other sites (including sibling subdomains) are now rejected.
- Security: receipt uploads are checked by their actual file contents, not the type the browser reports, and receipts are served with a restrictive Content-Security-Policy. Receipts with non-ASCII filenames can now be downloaded.
- Security: the read-only API token must be a generated 64-character token and is compared in constant time.
- Security: unexpected server errors no longer return internal error details, and failed logins with an unknown username no longer record what was typed.
- Security: the password reset script now prompts for the new password instead of taking it on the command line. The Docker image keeps the app's code read-only to the app user, and startup no longer re-owns every file in the data volume.
- Security: updated dependencies to fix known vulnerabilities, including Fastify, its static file server and upload handling, React Router, Zod and Vite. `npm audit` now reports no known vulnerabilities in the backend or frontend.
- Ledger: on mobile, the page can now scroll past the end of the list so the + button no longer covers the page navigation.

---

## v1.17.1 — 2026-12-05

### Enhancements
- Budget: a category can now be rolled forward more than once in the same period. Each roll forward adds to the period's existing rollover, so overspending (or leftover money) that builds up after an earlier roll forward can be rolled forward too.
- Budget: the category details view now lists the transactions counted towards that category for its current period (e.g. this week for weekly categories, this month for monthly). Split transactions show only the portion allocated to the category.
- Budget: the category details **Edit** button now uses a light orange fill so it no longer reads as dark red, and the breakdown and transaction panels are wider on mobile.

### Bug Fixes
- Reports: the Spending **Avg/wk** column now divides by the actual weeks covered, rather than by the ISO week number or a flat 52. In the year budgeting started, the average counts from the first month in full swing: the first month with spending in at least half as many categories as the busiest month. A few transactions entered retrospectively no longer pull the start earlier, and the average is no longer understated when the budget started part way through a year. Later years use the full year.

---

## v1.17.0 — 2026-11-29

### New Features
- Rules: new **Transaction Type → Transfer** action converts matching transactions into transfers on create, edit, CSV import and when running rules; category, splits and investment details are cleared so they no longer affect the budget.
- Budget: the add menu now includes **Add Income Group**, and the category group picker lists income groups alongside spending groups.
- Budget: hover over a category's balance (desktop) to see the full calculation. Each cover, sweep and rollover is listed by name, e.g. *Covering Finn School*, *Rolled in from wk of 15 Nov*.
- Budget: tapping a category now opens a **details** view instead of the editor. It shows the group, period, notes (if any), archived status and the full balance breakdown, with **Edit** to open the editor. Cover, Sweep and Roll Forward buttons are there on mobile; on mobile, Cover can now use other categories as a source too.

### Bug Fixes
- Rules: conflict detection no longer blocks unrelated rules (e.g. "contains Coles" vs "contains Direct Debit") or rules that only set the same value.
- Rules: renaming, regrouping or enabling/disabling a rule is no longer blocked by an existing overlap, fixing the Rules page toggle silently failing.
- Notes fields (category and account editors) were stuck at one line high and scrolled instead of wrapping. They now show three lines and can be resized taller.
- Budget API: `rolledOut` was reported as 0 when overspending was rolled forward. It now holds the signed amount, so the balance breakdown adds up.
- Annual categories now reset in Week 1 of the new year instead of Week 2. The annual period now begins on the week the budget page labels Week 1, for both Sunday- and Monday-start weeks.

### Enhancements
- Rules: a more specific rule (e.g. "description is Apple and amount is 23.99") can now override a general one (e.g. "description contains Apple") and always takes priority, regardless of group or creation order.
- Rules: rules run in group order then rule order; disabled rules are ignored for conflicts; genuine conflicts show a clearer message with a **Save anyway** option.
- Budget (mobile): expense categories show **Spent** and **Balance** instead of Weekly and Balance. Weekly is still shown on wider screens and in the weekly allocation total.
- Budget: "Hidden category" is renamed **Archive category**. The row badge now reads *Archived*, and the Budget page toggle is **Show archived**. Behaviour is unchanged.
- Budget: in the category editor, Catch Up now sits below Archive category so Notes is directly under the amount and period.
- Budget: the text tags on category rows (covered, covering…, swept to…, swept, rolled forward, rollover) are replaced by small icons. The icon shows which way the money moved (in, out, rolled in, rolled forward) and the colour shows what kind of money it was: green for excess money, red for overspending. Hover an icon for details. The duplicate "swept to X" + "swept" tags are gone.
- Budget: action buttons use the same icons as the status icons, coloured by the state they act on: Cover in red (overspent), Sweep in green (money left over) and Roll Forward in blue. Roll Forward is always the rightmost button.
- Budget: undo is done from the details view's breakdown instead of the row's Undo Roll button and the × on tags. Click **×** to mark a cover, sweep or rollover for undo; it's struck through, the balance shows the result, and a **Save** button applies it (closing discards it). Covers and sweeps to or from savings accounts can now be undone too, which deletes both transactions from the ledger.

---

## v1.16.6 — 2026-11-22

### Bug Fixes
- Budget: week labels now remain on the correct ISO week across year boundaries for both Sunday-start and Monday-start periods.

---

## v1.16.5 — 2026-11-22

### Bug Fixes
- Budget: annual categories now reset at ISO week 1, keeping year and period boundaries aligned with the displayed ISO week numbering.

---

## v1.16.4 — 2026-09-25

### Bug Fixes
- Budget: linked savings and debt categories now allow editing budget amounts, periods, and notes while keeping account-controlled fields protected; budget changes use the displayed week.
- Budget: overspending rolled into the next period is now deducted from that period instead of being treated as additional available balance.
- Transactions: hidden categories remain visible when editing an existing transaction while staying excluded from category choices.
- Transactions: Safari keyboard navigation now moves from Amount to Category and opens the category search automatically.
- Transactions: clicking the category field no longer immediately closes the dropdown it just opened.
- UI: selecting text beyond a modal boundary no longer closes the modal.

### Enhancements
- Budget: cover overspend defaults to an account source with the full overspent amount prefilled, preferring savings accounts.
- Budget: verbose covering and sweep tags are hidden on mobile so balances remain visible.
- Budget: category balances show grey at exactly $0.00 and orange when below 20% of the budgeted amount remains.

## v1.16.3 — 2026-06-16

### Bug Fixes
- Investments: transaction fees can now be recorded separately from trade value and are included in cost basis, so total gain/loss reflects brokerage fees correctly.
- Investments: partial sells now reduce remaining cost basis proportionally instead of subtracting sale proceeds from the holding.

---

## v1.16.2 — 2026-06-15

### Bug Fixes
- Reports: investment portfolio chart Y-axis labels now show distinct dollar values for smaller ranges instead of rounding multiple ticks to the same `$1k` label.

### Enhancements
- Settings: added a date format preference and applied it across Ledger, Budget, Reports, Audit, and other date displays.
- Branding: refreshed the Dosh logo, favicon, thumbnail, and PWA icon assets.

---

## v1.16.1 — 2026-06-14

### Bug Fixes
- Reports: liabilities and debt account balance history now include payments made from other accounts against linked debt categories, so paid-off debts no longer show their starting balance in Portfolio reports.
- Reports: closed accounts are hidden from Portfolio status/progress reports, including Net Worth, Account Balances, and Goals, while historical cashflow reports remain unchanged.
- Budget: closing a debt account now hides its automatically linked debt category, and reopening the account restores or recreates that category.

### Enhancements
- Cashflow: Spending by Category now includes an average weekly spend column based on the selected year's total divided by the current week for the current year.
- Reports: desktop layout now uses a little more available width to reduce cramped report columns.

---

## v1.16.0 — 2026-05-19

### New Features
- AI API: two read-only endpoints (`GET /api/ai/snapshot` and `GET /api/ai/transactions`) authenticated via a static Bearer token, designed for AI tools and automation. The snapshot returns accounts with current balances, the full budget for any requested week, and the last 90 days of transactions in a single call. The transactions endpoint supports filtering by date range, account, and category with pagination. The token is generated and managed from the Settings page (admin-only).

---

## v1.15.3 — 2026-05-19

### Bug Fixes
- Settings: deleting a user no longer fails silently. The delete failed against the database because audit log, transaction, budget history and rollover rows referenced the user; those references are now nulled out before the user is removed, so the audit trail is preserved by username.
- Settings: delete and promote/demote actions now use Dosh's standard confirmation modal instead of a browser prompt, and backend errors (e.g. "Cannot delete the last admin") are surfaced in the modal instead of being swallowed.

---

## v1.15.2 — 2026-05-18

### Bug Fixes
- Read-only users no longer see edit, add, delete, cover, sweep, roll-forward, reconcile, import, or drag-to-reorder controls on the Budget and Ledger pages. Transaction and category rows are no longer clickable, checkboxes are hidden, and the inline category dropdown on the ledger is replaced with plain text. The backend already rejected these as 403; the UI now matches.
- Mobile hamburger menu hides Rules and Settings for read-only users and shows the "Read-only" pill next to the username.

---

## v1.15.1 — 2026-05-16

### Bug Fixes
- Role selector and Make Read-only / Make Admin actions now appear on the Settings → Users list. The v1.15.0 release shipped these only on a stale, unrouted Users page, leaving the actual user management UI unchanged.

---

## v1.15.0 — 2026-05-16

### New Features
- Read-only user role: admins can create or demote users to a read-only role with access to only the Budget, Ledger and Reports views. Read-only users cannot create, edit, delete or import anything anywhere in the app, and have no access to Rules, Settings, Users or the Audit log.

---

## v1.14.1 — 2026-05-05

### Enhancements
- Auth: session timeout extended from 30 to 90 days
- UI: Button primary variant updated to outlined style with hover fill
- UI: ConfirmModal supports configurable cancel label; confirm button uses primary style, cancel uses danger style

### Bug Fixes
- Budget: newly added category groups now appear immediately in the category modal group dropdown without requiring a page refresh
- Accounts: goal amount and target date now saved when creating a savings account, so it appears in the Goals report immediately

---

## v1.14.0 — 2026-04-23

### New Features
- Budget: roll forward a category's remaining balance to the next period; supports partial amounts and is fully undoable
- Budget: cover, sweep, and roll forward actions are now always-visible icon buttons on desktop (replacing context menus); roll forward and undo roll are accessible via the category modal on mobile
- Budget: categories can now be moved to a different group via the category edit modal
- Ledger: new "Possible duplicates" filter on the transaction list — highlights transactions that share the same date, amount, account, and payee as another transaction in the same account

### Enhancements
- Budget: catch up toggle now automatically resets when a new period starts, so it only applies to the period in which it was enabled
- Budget: cover modal now accepts a partial amount, allowing an overspend to be covered across multiple transactions or sources
- Budget: collapse chevron added to all group headers; rotates to indicate expanded/collapsed state
- Ledger: collapse chevron added to Accounts and Transactions section headers
- UI enhancements

### Bug Fixes
- Budget: removed the "Investment Category" toggle from the category modal — investment categories are determined by the group, not a per-category flag
- Portfolio: investments breakdown no longer requires horizontal scrolling on mobile; Units and Gain/Loss columns are hidden on small screens, with gain/loss shown inline under the ticker
- Ledger: potential duplicates filter no longer flags transfer transactions; transfers are intentional paired operations and should never be treated as duplicates

---

## v1.13.2 — 2026-04-17

### New Features
- Portfolio Breakdown: assets can now be excluded from the breakdown; excluded assets are hidden by default with a toggle to show/re-add them; exclusions persist across sessions
- Ledger filter: added a "No payee" option to the payee filter to show only transactions with no payee set

### Enhancements
- Ledger mobile view: payee is now the primary field on each transaction row, with account name shown below; falls back to description if no payee is set, or "Transfer" for transfer transactions
- Ledger desktop: closing the filter panel now clears all active filters

### Bug Fixes
- Ledger mobile view: transfer transactions no longer show "Uncategorised" as a category label

---

## v1.13.1 — 2026-04-16

### Bug Fixes
- Fixed Reports page rendering a black screen after navigating to it — caused by a React hooks violation introduced in v1.13.0

---

## v1.13.0 — 2026-04-16

### New Features
- Investments report now shows a portfolio value-over-time chart; clicking a holding focuses the chart on that ticker
- New Portfolio Breakdown section shows each asset as a percentage of total assets; investment tickers are listed individually
- Receipt attachments for transactions — attach JPEG, PNG, WebP, GIF, or PDF files (up to 10 MB) to any transaction; receipts are stored on the server and viewable inline; a paperclip icon appears on transaction rows that have attachments
- "Has receipts" filter on the transaction list — show only transactions with attachments

### Bug Fixes
- In vs Out report query simplified to correctly capture all cash flows; excludes system-category entries (starting balance, reconciliation) rather than filtering by category type
- Fixed Rules page group edit modal pre-populating with the wrong group name
- Fixed false positive conflict detection for OR-logic rules whose conditions are on different fields than the existing rule
- Fixed reconciliation with a past date incorrectly including post-date transactions in the balance calculation, causing the adjustment to offset the current balance
- Fixed predicted payoff/goal date displaying as YYYY-MM; now shown as MM/YY
- Fixed investment cost basis showing $0 when a purchase was entered as a credit transaction; cost basis now uses ABS(amount) weighted by quantity sign, correct regardless of debit or credit entry
- Fixed sell transactions not reducing holdings quantity; credit (sell) transactions now correctly negate the quantity
- Refreshing prices now also recalculates all holdings cost basis, fixing any stale data
- Fixed Contributed column header not shown on mobile in the Savings & Investments section

---

## v1.12.1 — 2026-04-15

### Enhancements
- In vs Out report now includes all cash flows — transfers, covers, and sweeps are counted alongside income and expenses

### Bug Fixes
- Ledger net worth now includes current investment portfolio value
- Account balances chart Y-axis no longer shows duplicate tick labels; values ≥ $1M now display as `$1M` instead of `$1000k`
- Overspend report now uses the budget amount in effect at the time of each period rather than an averaged historical amount — fixes false overspend on categories whose budget was ever changed
- Budget page modals now appear correctly on mobile when the week navigation bar is visible

---

## v1.12.0 — 2026-04-15

### New Features
- **Investment tracking** — mark a budget category as an investment and associate a ticker; buy and sell transactions record quantity held; a portfolio view in Reports shows holdings, current price, market value, and gain/loss
- **Savings & Investments section on the Budget page** — investment categories appear alongside savings accounts at the bottom of the budget view, with budgeted contribution, spent, and balance columns
- **Portfolio value chart** — historical portfolio value per ticker plotted over time, shown in the Portfolio tab of Reports
- **New Portfolio tab on the Reports page** — groups Net Worth, Account Balances, Goals, and Investments into one place
- **Income by Category report** in the Cashflow tab — stacked bar chart broken down by income group, with a full 12-month category table on desktop and a month-selector breakdown on mobile

### Enhancements
- Reports page reorganised: Cashflow tab now contains Spending by Category, Overspend, Income by Category, In vs Out, and Payees; Goals and Investments moved under the Portfolio tab alongside Net Worth and Account Balances
- In vs Out account filter replaced with a left-side account list (same style as Payees) — "All accounts" selected by default
- Cashflow section order updated: Spending by Category → Overspend → Income by Category → In vs Out → Payees
- Net Worth chart now appears above the summary stat cards
- Net Worth line colour turns red when net worth is negative or trending down month-over-month
- Account balances chart Y-axis now always includes $0 when an individual account is selected, with clean tick intervals
- Net worth, assets, and liabilities charts Y-axis domain now always extends down to $0 (or below for negative balances)
- Goal charts now use a custom solid/dashed line legend instead of the Recharts default
- Debt started date can now be edited from the debt account editor
- Navigation "Accounts" renamed to "Ledger"

### Bug Fixes
- Categorised debt payments are now correctly included in goal payoff projections
- Debt current balance in goal projections now calculated correctly
- In vs Out now correctly handles split transactions
- Closed savings accounts no longer shown in the Budget page Savings & Investments section
- Portfolio holdings correctly aggregate per ticker across all accounts
- Modal scroll lock on mobile now preserves the page scroll position when the modal is closed
- Modal bottom padding on mobile increased to clear the bottom navigation bar
- Investment quantity field now supports up to 10 decimal places

---

## v1.11.1 — 2026-04-12

### Bug Fixes
- Account balances chart now supports clicking a row to isolate that account and auto-scale the Y-axis — makes changes in smaller accounts visible alongside large ones like superannuation
- Sidebar now correctly stays fixed while page content scrolls on desktop
- Debt payoff projections now appear correctly when the account was created in the same month as the first payments
- Overspend report now shows one summarised row per category for the full year instead of a separate row per budget period
- Week navigation on the budget page now animates with a slide transition on mobile

---

## v1.11.0 — 2026-04-12

### New Features
- Sweep unspent balance to savings — when a category has leftover budget, a **Sweep** button appears on hover (desktop) or in the category editor (mobile). Enter an amount, select the spending and savings accounts, and the unspent money is transferred out and the category balance reduced accordingly

### Bug Fixes
- Overspend report: credit and refund transactions now reduce the reported spent amount for a category, instead of being ignored
- Overspend report: weekly and fortnightly categories are now compared per-week (and per-fortnight) instead of being averaged across the month — individual overspent weeks now appear correctly
- Overspend report: now shows one summarised row per category for the full year, instead of a separate row per budget period
- In vs Out report: starting balance and reconciliation transactions are now excluded, so the chart reflects real income and expenses only
- Sweep transactions now display in grey like cover and transfer amounts in the transaction list
- Sidebar now stays fixed while page content scrolls on desktop — main content area scrolls independently

---

## v1.10.1 — 2026-04-12

### Enhancements
- Swipe left/right on the Budget page to navigate between weeks on mobile
- Cover button now appears in the category editor modal on mobile when the category is overspent — no need to close the modal to cover an overspend
- Mobile nav bar height increased for easier tapping
- Long press on budget group rows and account rows now reliably opens the editor — fixed text-selection interference by adding CSS user-select: none and reducing the trigger threshold to 600ms

---

## v1.10.0 — 2026-04-12

### Enhancements
- Rebuilt mobile UI: bottom tab bar navigation replaces the top header; More menu is a bottom popup above the nav bar for easier one-handed use
- Floating action button (FAB) on the Budget and Accounts pages on mobile — tap to expand a speed dial with quick access to common actions (add group, category, transaction, account, import, reconcile)
- Budget page week navigation is now a fixed bar above the mobile nav; tap the week label to jump to the current week; current week is highlighted in green
- Budget group rows support long-press (1 second) to open the group editor on mobile; quick tap collapses/expands categories
- Account rows support long-press (1 second) to open the account editor on mobile; quick tap filters the transaction list to that account
- Budget table on mobile hides the Spent column (expense groups) and Outstanding column (debt groups) to maximise category name space
- Transaction filters on mobile now open as a modal instead of an inline panel
- Tapping an account on mobile instantly filters the transaction list without opening the filter modal
- Edit button on budget group rows moved to desktop only; period indicators moved to the left of category names with fixed width
- Cash Flow report In vs Out now includes all transaction types (starting balances, reconciliation, etc.) — transfers remain excluded
- Debt Payment budget table columns (Budgeted, Weekly, Paid, Outstanding) now align with the expense table columns

### Bug Fixes
- Closing the search bar on the Accounts page now clears the active search filter
- Debt accounts with only one month of transaction history now correctly show payoff projections in the Goals report
- Filtering by uncategorised transactions now clears automatically when the last uncategorised transaction is categorised
- Changing an existing account type to Debt now correctly creates the linked budget category
- Budget page now updates immediately after adding or modifying an account — no manual refresh required

---

## v1.9.3 — 2026-04-10

### New Features
- Accounts can now be closed — funds are transferred to another account before closing, and closed accounts are hidden from the UI with a toggle to show them
- Category balances are now shown next to category names in all dropdowns throughout the app
- Delete buttons throughout the app (accounts, transactions, categories, groups, rules) now show a confirmation prompt before deleting

### Bug Fixes
- Credit transactions (e.g. refunds) now correctly reduce category spent and update the balance
- New payees added during a transaction are now available immediately in subsequent modals — no page refresh required

### Enhancements
- Budget page footer no longer shows the unallocated amount — only the total weekly allocation is displayed
- Goal cards with a target date now show the weekly contribution needed to reach the goal on time

---

## v1.9.2 — 2026-04-05

### Bug Fixes
- Cover transactions can now be deleted — click the row to open a read-only modal with a delete button, or select via checkbox for bulk delete
- Cover transactions can now have their date and account edited — the date update applies to both legs
- Covers on non-weekly categories (monthly, quarterly, annually, fortnightly) now persist for the full period, not just the week they were created
- Dates now use server/browser local time instead of UTC, fixing incorrect "today" in non-UTC timezones (e.g. dates showing as yesterday before 10am in UTC+10)
- Settings page now correctly reflects the current version number

---

## v1.9.1 — 2026-04-04

### Bug Fixes
- Category filter now includes split transactions where at least one split matches the selected category

---

## v1.9.0 — 2026-04-04

### New Features
- Transactions can now be retyped as a transfer when editing — changing away from transfer removes the paired leg
- Running balance column on the desktop transaction table, toggled via a slider next to the Uncategorised button — hidden by default, state persists across sessions

### Bug Fixes
- Running balance is now computed server-side per account, making it accurate on any page and with any filter applied, and automatically correct after adding, editing, or deleting transactions
- Preserve debit/credit sign when retyping a transaction as transfer (was incorrectly flipping debits to positive, inflating account balances)

---

## v1.8.2 — 2026-04-01

### Bug Fixes
- Debt Payments table no longer shows the Balance column header on mobile — only Outstanding is shown, matching the data rows

---

## v1.8.1 — 2026-04-01

### Bug Fixes
- Debt category rows on mobile no longer show the balance column — only outstanding is shown, preventing horizontal scroll

---

## v1.8.0 — 2026-03-31

### New Features
- Debt accounts now have auto-created budget categories — payments categorised to a debt category reduce the account balance, with a dedicated Debt Payments section in the budget alongside Income
- Client IP address recorded in the audit log for all user actions
- Failed login attempts logged in the audit trail
- Ignore Rules toggle on the transaction form and bulk edit — skip automatic rule application per transaction

### Bug Fixes
- Transaction rules now always override existing field values, including an already-set category
- Rules now applied when saving a transaction with no category set

### Enhancements
- System section added to Settings for week start day and dynamic calculations configuration

---

## v1.7.0 — 2026-03-30

### New Features
- Searchable category, account, and payee filters on the transactions list — static selects replaced with comboboxes; account and payee filters added end-to-end (backend + frontend)
- Goal target date on savings accounts — set a target month/year; the Goals report shows "On track" or "Off track" based on the projected balance trend
- Debt payoff projections in the Goals report — active debt accounts now appear alongside savings goals with balance history and a projected paid-off date

### Bug Fixes
- Payee filter options sourced from the transactions table instead of the payees table — CSV-imported payees that bypassed the payees upsert now appear correctly in the dropdown
- Opening searchable filter dropdowns no longer causes a scroll jump

### Enhancements
- Number input spinners hidden globally for cleaner numeric fields
- Per-field clear button on searchable filter dropdowns (category, account, payee)

---

## v1.6.0 — 2026-03-28

### New Features
- Per-category catch-up toggle — when enabled on a category, the weekly equivalent is recalculated from the most recent budget change to the end of the period, so mid-period adjustments spread correctly across remaining weeks rather than inflating totals
- CLI password reset script — run `npm run reset-password -- <username> <password>` (dev) or via `docker exec` (production) to reset a password without logging in

### Bug Fixes
- Fortnightly categories used the wrong monthly equivalent in the Overspend report (×52 instead of ×26), causing the threshold to be doubled and overspend to never appear
- Net Worth report showed $0 for accounts in months before their first transaction instead of the account's starting balance
- Income categories ignored the configured week-start day when calculating period boundaries, defaulting to Sunday regardless of settings
- Starting balance transactions on debt accounts now preserve the correct sign instead of always being forced positive
- Bulk deleting cover transactions is now blocked with a clear error — covers must be removed individually to keep budget state consistent

### Enhancements
- Login page now shows the full Dosh logo instead of text branding
- Clicking an account row now filters the transaction list to that account; clicking again clears the filter. An edit icon button replaces the previous row-click-to-edit behaviour
- CSV import duplicate detection now matches on date + amount + payee when a payee is present, reducing false positives when two legitimate same-day same-amount transactions exist
- Budget week calculations batch all history, spent, covers, and received queries instead of issuing multiple queries per category
- Muted text color lightened for better readability on dark backgrounds

---

## v1.5.0 — 2026-03-25

### New Features
- Drag-to-reorder accounts on the Accounts page (desktop only) — grip handles appear on hover, order is persisted across sessions; accounts can be dragged freely across all account types

### Enhancements
- Transaction and budget tables are now edge-to-edge on mobile (no side borders or rounded corners)
- Account list redesigned with explicit Name, Type, Notes, and Balance columns; type grouping removed in favour of free-form ordering
- Bulk transaction actions (Edit, Delete, Clear) moved inline into the transactions toolbar instead of a separate bar
- Income "Received" totals in the budget table now align under the Balance column
- Budget group rows and table headers use a subtle tint (`bg-white/5`) for better visual separation
- Cover button repositioned as an absolute overlay so it no longer affects table column widths

---

## v1.4.0 — 2026-03-24

### New Features
- Reports section with four tabs: Cashflow (spending by category, in vs out, net worth, and account balances), Overspend (categories and months where spending exceeded budget), Payees (income and expenses per payee with search), and Goals (savings account balance history with projections to goal)
- Drag-to-reorder budget groups and categories on the budget page (desktop only) — grip handles appear on hover, order is persisted
- Resizable columns on all tables (desktop only) — drag the right edge of any column header to resize; widths are saved per table across sessions

### Enhancements
- Wider desktop layout (up from 1024px to 1280px max width) across Budget, Accounts, and Reports pages

---

## v1.3.1 — 2026-03-23

### Bug Fixes
- Fixed false positive conflict detection for rules using `contains`, `starts_with`, or `ends_with` conditions on the same field with different values (e.g. "Description contains CENTRELINK" no longer conflicts with "Description contains WESTPAC CARDS")

---

## v1.3.0 — 2026-03-23

### New Features
- Rules engine — create rule groups with AND/OR conditions (date, account, payee, description, category, amount) and multiple actions (set any field); rules apply automatically on transaction creation and CSV import, and can be run on-demand against all transactions (all rules or a single rule)
- Searchable category combobox in the transaction editor and the inline category column on the transactions list
- "Split..." option in the inline category combobox opens the transaction editor directly in split mode

### Bug Fixes
- Cover (overspend) transactions can now be selected and deleted; deleting a cover reverts the category balance to negative

### Enhancements
- Category balance shown in orange when it falls below 10% of the budgeted amount

---

## v1.2.1 — 2026-03-23

### Bug Fixes
- Fixed "Invalid input" error when saving an edited transaction — the update endpoint rejected an empty splits array, causing all non-split edits to fail
- Fixed a stray "0" appearing in the transaction edit form for transactions with a non-unlisted category

---

## v1.2.0 — 2026-03-23

### New Features
- Transactions list is now paginated — 100 items per page with previous/next controls and an X–Y of Z counter; page resets automatically when filters change

### Bug Fixes
- Description column is now a fixed width so it no longer pushes the Category column off-screen on wide viewports

---

## v1.1.0 — 2026-03-23

### New Features
- Split transactions — assign a single transaction across multiple categories with individual amounts and optional notes
- "Split..." option in the inline category dropdown on the transactions list, opening the transaction editor directly in split mode

### Enhancements
- Collapsed/expanded state for budget groups and page sections is now remembered across navigation
- Period badges (wk / fn / mo / qtr / yr) are now colour-coded and visible on mobile

### Bug Fixes
- Weekly equivalent now rounds up (ceiling), so the displayed weekly amount never underestimates the true weekly cost

---

## v1.0.1 — 2026-03-23

### Bug Fixes
- Fixed container failing to start when a named Docker volume is mounted at `/data` — volume directories are created as `root:root` by the Docker daemon, causing the non-root `dosh` user to be unable to open the database file

---

## v1.0.0 — 2026-03-23

### New Features
- Zero-based envelope budgeting with weekly (Sunday–Saturday) budget periods
- Budget categories with weekly, fortnightly, monthly, quarterly, and annual periods; spent resets at the end of each category's own period
- Weekly equivalent column — fixed formula per period (weekly = budgeted amount, fortnightly = amount × 2, monthly = (amount × 12) ÷ 52, quarterly = (amount × 4) ÷ 52, annually = amount ÷ 52); planning only, does not affect balances
- Budget history — amount changes only affect the current and future weeks; past weeks reflect the amount that was set at the time
- Cover overspend — transfer from a savings account to cover an overspent category; creates a tagged transfer transaction
- Account management — transactional, savings, and debt accounts with calculated current balances
- Reconciliation — enter your actual bank balance to create a reconciliation adjustment transaction
- Starting Balance — set an opening balance when creating an account, or add one later via the transaction type selector
- Transactions list with inline category assignment; filter by date, account, category, or search by payee/description/amount
- CSV import wizard — column mapping, date format selector (DD/MM/YYYY, MM/DD/YYYY, YYYY-MM-DD), duplicate detection by date and amount
- Bulk transaction actions — select multiple transactions to delete or reassign category
- Multi-user support with argon2 password hashing and httpOnly cookie sessions (30-day expiry)
- First-run setup wizard — creates the first user and two default accounts
- Audit log tracking all data and user events
- Dark mode UI with green accent colour
- Mobile-friendly layout — sidebar navigation on desktop, bottom navigation on mobile
- Docker deployment — single container, SQLite database, persistent named volume
