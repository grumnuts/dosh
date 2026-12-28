import { useAuth } from '../hooks/useAuth'
import { MfaSetup } from '../components/auth/MfaSetup'

export function MfaSetupPage() {
  const { refresh, logout } = useAuth()

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-bg">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <img src="/DoshLogoFull.png" alt="Dosh" className="h-16 w-auto mx-auto" />
        </div>
        <div className="card p-6 space-y-4">
          <div>
            <h1 className="text-base font-semibold text-primary mb-1">Set up two-factor authentication</h1>
            <p className="text-sm text-secondary">An admin requires this for your account before you can use Dosh.</p>
          </div>
          <MfaSetup onDone={refresh} />
        </div>
        <div className="text-center mt-4">
          <button type="button" className="text-xs text-muted hover:text-primary" onClick={() => logout()}>Sign out</button>
        </div>
      </div>
    </div>
  )
}
