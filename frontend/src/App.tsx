import { lazy, Suspense, useEffect, useState } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './hooks/useAuth'
import { authApi } from './api/auth'
import { Layout } from './components/layout/Layout'
import { LoginPage } from './pages/LoginPage'
import { SetupPage } from './pages/SetupPage'
import { MfaSetupPage } from './pages/MfaSetupPage'
import { BudgetPage } from './pages/BudgetPage'
import { AccountsPage } from './pages/AccountsPage'

// Less-used pages load on demand; Reports alone pulls in the charting library
const ReportsPage = lazy(() => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })))
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))
const AuditPage = lazy(() => import('./pages/AuditPage').then((m) => ({ default: m.AuditPage })))
const RulesPage = lazy(() => import('./pages/RulesPage').then((m) => ({ default: m.RulesPage })))

function AppRoutes() {
  const { user, loading } = useAuth()
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null)
  const [setupChecked, setSetupChecked] = useState(false)

  useEffect(() => {
    authApi
      .setupStatus()
      .then((res) => setNeedsSetup(res.needsSetup))
      .catch(() => setNeedsSetup(false))
      .finally(() => setSetupChecked(true))
  }, [])

  if (loading || !setupChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <img src="/DoshLogo.png" alt="Dosh" className="h-12 w-auto animate-pulse" />
      </div>
    )
  }

  if (needsSetup) {
    return (
      <SetupPage
        onComplete={() => {
          setNeedsSetup(false)
          // Redirect to login after setup
          window.location.href = '/login'
        }}
      />
    )
  }

  if (!user) {
    return <LoginPage />
  }

  if (user.mfaSetupRequired) {
    return <MfaSetupPage />
  }

  const isReadonly = user.role === 'readonly'

  return (
    <Layout>
      <Suspense fallback={<div className="p-6 text-sm text-muted">Loading…</div>}>
      <Routes>
        <Route path="/" element={<Navigate to="/budget" replace />} />
        <Route path="/budget" element={<BudgetPage />} />
        <Route path="/transactions" element={<Navigate to="/accounts" replace />} />
        <Route path="/accounts" element={<AccountsPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        {!isReadonly && (
          <>
            <Route path="/users" element={<Navigate to="/settings" replace />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/audit" element={<AuditPage />} />
            <Route path="/rules" element={<RulesPage />} />
          </>
        )}
        <Route path="*" element={<Navigate to="/budget" replace />} />
      </Routes>
      </Suspense>
    </Layout>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  )
}
