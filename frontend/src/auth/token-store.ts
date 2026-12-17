const STORAGE_KEY = 'practice-desk.access-token'

let memoryToken: string | null | undefined

/**
 * Persists the bearer token so sessions survive reloads. localStorage is
 * readable by any script on the origin; see docs/integration-notes.md for the
 * httpOnly-cookie alternative.
 */
export const tokenStore = {
  get(): string | null {
    if (memoryToken !== undefined) return memoryToken
    try {
      memoryToken = window.localStorage.getItem(STORAGE_KEY)
    } catch {
      memoryToken = null
    }
    return memoryToken
  },
  set(token: string) {
    memoryToken = token
    try {
      window.localStorage.setItem(STORAGE_KEY, token)
    } catch {
      /* storage unavailable: keep in memory only */
    }
  },
  clear() {
    memoryToken = null
    try {
      window.localStorage.removeItem(STORAGE_KEY)
    } catch {
      /* ignore */
    }
  },
  /** Fires when another tab signs in or out. */
  subscribe(listener: (token: string | null) => void): () => void {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return
      memoryToken = event.newValue
      listener(event.newValue)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  },
}
