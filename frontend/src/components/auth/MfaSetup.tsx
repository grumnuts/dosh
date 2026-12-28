import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { renderSVG } from 'uqr'
import { mfaApi } from '../../api/auth'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'

export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [copied, setCopied] = useState(false)

  return (
    <div className="space-y-4">
      <p className="text-sm text-secondary">
        Save these recovery codes somewhere safe, such as a password manager. Each one signs you in once if you lose
        your authenticator. <strong className="text-primary">They won't be shown again.</strong>
      </p>
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-sm text-primary bg-surface-2 border border-border rounded-lg p-4">
        {codes.map((code) => <li key={code}>{code}</li>)}
      </ul>
      <div className="flex justify-end gap-3">
        <Button
          variant="ghost"
          type="button"
          onClick={() => navigator.clipboard.writeText(codes.join('\n')).then(() => setCopied(true))}
        >
          {copied ? 'Copied!' : 'Copy'}
        </Button>
        <Button type="button" onClick={onDone}>I've saved them</Button>
      </div>
    </div>
  )
}

export function MfaSetup({ onDone, onCancel }: { onDone: () => void; onCancel?: () => void }) {
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')

  const { data: status } = useQuery({ queryKey: ['mfa'], queryFn: mfaApi.status })
  const setup = useMutation({ mutationFn: () => mfaApi.setup(password || undefined) })
  const enable = useMutation({ mutationFn: () => mfaApi.enable(code) })

  const needsPassword = status?.needsPassword
  const { mutate: startSetup } = setup
  useEffect(() => {
    if (needsPassword === false) startSetup()
  }, [needsPassword, startSetup])

  if (enable.data) return <RecoveryCodes codes={enable.data.recoveryCodes} onDone={onDone} />

  if (!setup.data) {
    return (
      <form onSubmit={(e) => { e.preventDefault(); setup.mutate() }} className="space-y-4">
        {needsPassword && (
          <Input
            label="Current Password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            autoFocus
          />
        )}
        {setup.isError && <p className="text-sm text-danger">{setup.error.message}</p>}
        <div className="flex justify-end gap-3">
          {onCancel && <Button variant="ghost" type="button" onClick={onCancel}>Cancel</Button>}
          <Button type="submit" loading={!status || setup.isPending}>Continue</Button>
        </div>
      </form>
    )
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); enable.mutate() }} className="space-y-4">
      <p className="text-sm text-secondary">
        Scan this with an authenticator app, such as 1Password or Google Authenticator, then enter the 6-digit code it shows.
      </p>
      <img
        src={`data:image/svg+xml,${encodeURIComponent(renderSVG(setup.data.uri, { border: 2 }))}`}
        alt="QR code for your authenticator app"
        className="w-48 h-48 mx-auto rounded-lg"
      />
      <div className="text-center">
        <p className="text-xs text-muted">Can't scan it? Enter this key instead:</p>
        <code className="text-xs font-mono text-primary break-all">{setup.data.secret.replace(/(.{4})(?=.)/g, '$1 ')}</code>
      </div>
      <Input
        label="Code"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
      />
      {enable.isError && <p className="text-sm text-danger">{enable.error.message}</p>}
      <div className="flex justify-end gap-3">
        {onCancel && <Button variant="ghost" type="button" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" disabled={!code.trim()} loading={enable.isPending}>Turn On</Button>
      </div>
    </form>
  )
}
