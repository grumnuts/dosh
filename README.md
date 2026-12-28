# Dosh

A self-hosted, zero-based envelope budgeting app. Set a budget per category with weekly, fortnightly, monthly, quarterly, or annual periods — Dosh tracks your spending against each category and keeps everything in one place.

## Installation

**Prerequisites:** Docker

1. Create a `docker-compose.yml`:
   ```yaml
   services:
     dosh:
       image: grumnuts/dosh:latest
       ports:
         - "3000:3000"
       volumes:
         - dosh_data:/data
       environment:
         SECRET_KEY: your-secret-key-here
         TZ: Australia/Sydney

   volumes:
     dosh_data:
   ```

2. Generate a secret key and paste it in:
   ```bash
   openssl rand -base64 48
   ```

3. Start the app:
   ```bash
   docker compose up -d
   ```

4. Open [http://localhost:3000](http://localhost:3000) and create your first user. Do this straight away: until a user exists, anyone who can reach the app can claim it.

**Behind a reverse proxy:** Dosh trusts `X-Forwarded-For` / `X-Forwarded-Proto` only from loopback and private-network addresses, which covers a proxy on the same host or Docker network. If your proxy connects from elsewhere, set `TRUST_PROXY` to its IP or CIDR (comma-separated for several), or `true`.

## Features

- **Envelope budgeting** — assign a budget to each category with its own period (weekly through annually); spending tracks against that period
- **Transaction management** — manually add transactions or import bank CSVs with duplicate detection and column mapping; filter by date, account, payee, category, or use the possible duplicates view to spot accidental double-entries
- **Cover overspend** — transfer from a savings account or another category to cover an overspent category, tagged back to the budget; supports partial amounts to cover from multiple sources
- **Categorised transfers** — tag a transfer with an expense category so money moved in adds to the category's balance and money moved out takes from it; fund a holiday or one-off purchase from savings and keep the category balanced; transfer payees are set automatically from the accounts on each side
- **Sweep** — move unspent budget balance to a savings account or another category at the end of a period; the reverse of cover
- **Roll forward** — carry a category's remaining balance into the next period, including intentional overspending; partial amounts supported, roll forward again if the balance changes later in the period; fully reversible
- **Balance breakdown** — every category's balance is explained line by line (budgeted, spent, each cover, sweep, rollover and categorised transfer), with status icons on the budget page and undo for any cover, sweep or rollover from the category's details view, which also lists the transactions counted in the category's current period
- **Archive categories** — retire a category from the budget page and new transactions while keeping its history in reports
- **Debt tracking** — debt accounts auto-create a budget category; payments reduce the outstanding balance and appear in a dedicated Debt Payments section; closing a paid-off debt hides it from active budget and portfolio progress views
- **Investment tracking** — tag budget categories with a ticker symbol; buy and sell transactions record quantity, trade value, and fees; portfolio view shows holdings, market value, and fee-aware gain/loss with live prices; portfolio value-over-time chart with per-ticker drill-down; asset breakdown shows each holding as a percentage of total assets
- **Rules** — automatically set category, payee, description, account, amount, date or transaction type (e.g. convert to a transfer) when transactions match conditions; more specific rules override general ones, and overlapping rules that would disagree are flagged when saving
- **Reports** — cashflow, spending by category with weekly averages (counted from when your budget was in full swing), overspend, income by category, payee breakdown, savings goals, debt payoff projections, net worth, and investment portfolio
- **Ledger** — track checking, savings, and debt accounts; starting balances, reconciliation, and net worth calculated automatically
- **Catch Up** — weekly amounts are increased to cover the full budgeted amount by the end of the period, useful when adding new categories mid-period or when a bill increases
- **Audit log** — all user actions recorded with timestamps and client IP address; failed login attempts logged
- **Custom date formats** — choose how dates are displayed across Ledger, Budget, Reports, Audit, and Settings
- **Read-only users** — create accounts with read-only access to the Budget, Ledger and Reports views; useful for sharing your finances with an accountant, partner, or AI assistant without granting edit access
- **AI API** — read-only REST endpoints (`/api/ai/snapshot` and `/api/ai/transactions`) authenticated via a static Bearer token; returns accounts, budget allocations, and transaction history in a single call for use with AI tools, financial analysis scripts, or automation
- **Two-factor authentication** — authenticator app codes with one-time recovery codes; admins can require it for any user, who must then set it up before using the app, and can reset it for someone who has lost access
- **Security** — login throttling, hashed sessions, security headers and cross-site request protection, with uploads checked by file content
- **Mobile-optimised** — bottom tab bar navigation, floating action button with speed dial, and long-press interactions for quick access on mobile

---

For full documentation, visit the [Dosh Wiki](https://github.com/grumnuts/dosh/wiki).
