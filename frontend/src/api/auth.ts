import { api } from './client'

export type UserRole = 'admin' | 'readonly'

export interface AuthUser {
  id: number
  username: string
  role: UserRole
  mfaSetupRequired: boolean
}

export interface MfaStatus {
  enabled: boolean
  required: boolean
  recoveryCodesLeft: number
  needsPassword: boolean
}

type LoginResponse = { mfaRequired?: false; user: AuthUser } | { mfaRequired: true; challenge: string }

export const authApi = {
  me: () => api.get<{ user: AuthUser }>('/api/auth/me'),
  login: (username: string, password: string) =>
    api.post<LoginResponse>('/api/auth/login', { username, password }),
  verifyMfa: (challenge: string, code: string) =>
    api.post<{ user: AuthUser }>('/api/auth/mfa/verify', { challenge, code }),
  logout: () => api.post<{ ok: boolean }>('/api/auth/logout'),
  setupStatus: () => api.get<{ needsSetup: boolean }>('/api/setup/status'),
  setupInit: (username: string, password: string) =>
    api.post<{ ok: boolean }>('/api/setup/init', { username, password }),
}

export const mfaApi = {
  status: () => api.get<MfaStatus>('/api/auth/mfa'),
  setup: (password?: string) => api.post<{ secret: string; uri: string }>('/api/auth/mfa/setup', { password }),
  enable: (code: string) => api.post<{ recoveryCodes: string[] }>('/api/auth/mfa/enable', { code }),
  disable: (password: string, code: string) => api.post<{ ok: boolean }>('/api/auth/mfa/disable', { password, code }),
  replaceRecoveryCodes: (password: string, code: string) =>
    api.post<{ recoveryCodes: string[] }>('/api/auth/mfa/recovery-codes', { password, code }),
}
