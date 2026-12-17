import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, type LoginInput, type RegisterInput } from '@/api/adapter'
import { ApiError, onUnauthorized } from '@/api/http'
import { queryKeys } from '@/api/queries'
import type { User } from '@/api/types'
import { tokenStore } from './token-store'

export type SessionStatus = 'restoring' | 'authenticated' | 'anonymous' | 'unreachable'

interface SessionContextValue {
  status: SessionStatus
  user: User | null
  /** Why the user is signed out, shown on the sign-in page. */
  notice: 'expired' | 'signed_out' | null
  signIn: (input: LoginInput) => Promise<void>
  signUp: (input: RegisterInput) => Promise<void>
  signOut: () => Promise<void>
  retryRestore: () => void
}

const SessionContext = createContext<SessionContextValue | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [hasToken, setHasToken] = useState(() => !!tokenStore.get())
  const [notice, setNotice] = useState<SessionContextValue['notice']>(null)

  const me = useQuery({
    queryKey: queryKeys.me,
    queryFn: ({ signal }) => api.auth.me(signal),
    enabled: hasToken,
    staleTime: 5 * 60_000,
    retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
  })

  const endSession = useCallback(
    (reason: SessionContextValue['notice']) => {
      tokenStore.clear()
      queryClient.clear()
      setHasToken(false)
      setNotice(reason)
    },
    [queryClient],
  )

  // A 401 anywhere (including restoring with a rejected token) means the token is no longer valid.
  useEffect(() => onUnauthorized(() => endSession('expired')), [endSession])

  // Keep tabs in sync: signing out in one tab signs out the others.
  useEffect(
    () =>
      tokenStore.subscribe((token) => {
        queryClient.clear()
        setHasToken(!!token)
        if (!token) setNotice('signed_out')
      }),
    [queryClient],
  )

  const establish = useCallback(
    async (token: string, user: User | null) => {
      tokenStore.set(token)
      queryClient.clear()
      const resolved = user ?? (await api.auth.me())
      queryClient.setQueryData(queryKeys.me, resolved)
      setNotice(null)
      setHasToken(true)
    },
    [queryClient],
  )

  const signIn = useCallback(
    async (input: LoginInput) => {
      const session = await api.auth.login(input)
      await establish(session.access_token, session.user)
    },
    [establish],
  )

  const signUp = useCallback(
    async (input: RegisterInput) => {
      const session = await api.auth.register(input)
      await establish(session.access_token, session.user)
    },
    [establish],
  )

  const signOut = useCallback(async () => {
    try {
      await api.auth.logout()
    } catch {
      /* the token is discarded locally either way */
    }
    endSession('signed_out')
  }, [endSession])

  let status: SessionStatus
  if (!hasToken) status = 'anonymous'
  else if (me.data) status = 'authenticated'
  else if (me.error instanceof ApiError && me.error.isNetwork) status = 'unreachable'
  else if (me.error) status = 'anonymous'
  else status = 'restoring'

  const value = useMemo<SessionContextValue>(
    () => ({
      status,
      user: me.data ?? null,
      notice,
      signIn,
      signUp,
      signOut,
      retryRestore: () => void me.refetch(),
    }),
    [status, me, notice, signIn, signUp, signOut],
  )

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useSession() {
  const value = useContext(SessionContext)
  if (!value) throw new Error('useSession must be used inside SessionProvider')
  return value
}
