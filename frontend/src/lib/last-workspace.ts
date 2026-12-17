const FIRM_KEY = 'practice-desk.last-firm'
const CLIENT_KEY = (firmId: string) => `practice-desk.last-client.${firmId}`

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    /* ignore */
  }
}

/** Remembers navigation only (ids); never workspace data. */
export const lastWorkspace = {
  getFirm: () => read(FIRM_KEY),
  setFirm: (firmId: string) => write(FIRM_KEY, firmId),
  getClient: (firmId: string) => read(CLIENT_KEY(firmId)),
  setClient: (firmId: string, clientId: string) => write(CLIENT_KEY(firmId), clientId),
}
