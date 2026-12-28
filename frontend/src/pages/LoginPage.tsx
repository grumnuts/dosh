import { useState } from 'react'
import { useAuth } from '../hooks/useAuth'
import { ApiError } from '../api/client'
import { Input } from '../components/ui/Input'

export function LoginPage() {
  const { login, verifyMfa } = useAuth()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [challenge, setChallenge] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      if (challenge) await verifyMfa(challenge, code)
      else setChallenge(await login(username, password))
    } catch (err) {
      setCode('')
      if (err instanceof ApiError && (err.body as { expired?: boolean } | undefined)?.expired) setChallenge(null)
      setError(err instanceof ApiError ? err.message : 'Login failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-bg">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <img src="/DoshLogoFull.png" alt="Dosh" className="h-16 w-auto mx-auto" />
        </div>

        <div className="card p-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            {challenge ? (
            <Input
              key="code"
              label="Authentication Code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="one-time-code"
              hint="From your authenticator app, or a recovery code"
              autoFocus
              required
            />
            ) : (<>
            <div className="flex flex-col gap-1">
              <label className="text-xs font-medium text-secondary uppercase tracking-wide">
                Username
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="input-base"
                autoComplete="username"
                autoFocus
                required
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-xs font-medium text-secondary uppercase tracking-wide">
                Password
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="input-base"
                autoComplete="current-password"
                required
              />
            </div>
            </>)}

            {error && (
              <p className="text-sm text-danger text-center">{error}</p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="btn-primary w-full mt-2"
            >
              {loading ? 'Signing in...' : 'Sign in'}
            </button>
            {challenge && (
              <button
                type="button"
                className="w-full text-xs text-muted hover:text-primary"
                onClick={() => { setChallenge(null); setCode(''); setPassword(''); setError('') }}
              >
                Back
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  )
}
