import { z } from 'zod'

// The CSP forbids eval, so skip zod's JIT (and the new Function() probe that logs a CSP error).
// Imported first in main.tsx so it runs before any module builds a schema.
z.config({ jitless: true })
