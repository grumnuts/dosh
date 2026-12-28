import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { mfaApi } from '../../api/auth'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Modal } from '../ui/Modal'
import { MfaSetup, RecoveryCodes } from './MfaSetup'

function ReauthForm({ action, onClose, onDone }: { action: 'disable' | 'codes'; onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')

  const mutation = useMutation({
    mutationFn: async (): Promise<string[] | null> => {
      if (action === 'codes') return (await mfaApi.replaceRecoveryCodes(password, code)).recoveryCodes
      await mfaApi.disable(password, code)
      return null
    },
    onSuccess: (codes) => { if (!codes) onDone() },
  })

  if (mutation.data) return <RecoveryCodes codes={mutation.data} onDone={onDone} />

  return (
    <form onSubmit={(e) => { e.preventDefault(); mutation.mutate() }} className="space-y-4">
      <p className="text-sm text-secondary">
        {action === 'codes'
          ? 'Your old recovery codes will stop working.'
          : 'Your account will be protected by your password only.'}
      </p>
      <Input label="Current Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus />
      <Input label="Authenticator or Recovery Code" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" />
      {mutation.isError && <p className="text-sm text-danger">{mutation.error.message}</p>}
      <div className="flex justify-end gap-3 pt-2">
        <Button variant="ghost" type="button" onClick={onClose}>Cancel</Button>
        <Button type="submit" variant={action === 'disable' ? 'danger' : 'primary'} disabled={!password || !code.trim()} loading={mutation.isPending}>
          {action === 'codes' ? 'Get New Codes' : 'Turn Off'}
        </Button>
      </div>
    </form>
  )
}

export function MfaSettings() {
  const qc = useQueryClient()
  const [modal, setModal] = useState<'setup' | 'disable' | 'codes' | null>(null)
  const { data: status } = useQuery({ queryKey: ['mfa'], queryFn: mfaApi.status })

  const close = () => {
    setModal(null)
    qc.invalidateQueries({ queryKey: ['mfa'] })
    qc.invalidateQueries({ queryKey: ['users'] })
  }

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold text-secondary uppercase tracking-wide">Two-Factor Authentication</h2>
      <div className="card px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-secondary">
          {status?.enabled ? (
            <>
              <span className="text-accent">On.</span> {status.recoveryCodesLeft} recovery code{status.recoveryCodesLeft === 1 ? '' : 's'} left.
              {status.required && ' Required by an admin.'}
            </>
          ) : (
            'Ask for a code from an authenticator app when you sign in.'
          )}
        </div>
        {status && (
          <div className="flex items-center gap-2">
            {status.enabled ? (
              <>
                <Button variant="ghost" size="sm" onClick={() => setModal('codes')}>New Recovery Codes</Button>
                {!status.required && <Button variant="danger" size="sm" onClick={() => setModal('disable')}>Turn Off</Button>}
              </>
            ) : (
              <Button size="sm" onClick={() => setModal('setup')}>Turn On</Button>
            )}
          </div>
        )}
      </div>

      <Modal open={modal === 'setup'} onClose={close} title="Turn On Two-Factor Authentication">
        <MfaSetup onDone={close} onCancel={close} />
      </Modal>
      {(modal === 'disable' || modal === 'codes') && (
        <Modal open={true} onClose={close} title={modal === 'codes' ? 'New Recovery Codes' : 'Turn Off Two-Factor Authentication'}>
          <ReauthForm action={modal} onClose={close} onDone={close} />
        </Modal>
      )}
    </section>
  )
}
