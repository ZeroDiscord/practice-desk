import { Navigate, Outlet, useLocation } from 'react-router'
import { useFirms } from '@/api/queries'
import { useSession } from '@/auth/session'
import { ErrorState, FullPageLoader } from '@/components/states'
import { Button } from '@/components/ui/button'
import { lastWorkspace } from '@/lib/last-workspace'

export function RequireAuth() {
  const { status, retryRestore, signOut } = useSession()
  const location = useLocation()

  if (status === 'restoring') return <FullPageLoader label="Restoring your session" />
  if (status === 'unreachable') {
    return (
      <div className="flex min-h-svh flex-col items-center justify-center">
        <ErrorState
          error={new Error("Can't reach the Practice Desk API to restore your session.")}
          title="Connection problem"
          onRetry={retryRestore}
        />
        <Button variant="link" size="sm" onClick={() => void signOut()}>
          Sign out instead
        </Button>
      </div>
    )
  }
  if (status === 'anonymous') {
    return <Navigate to="/sign-in" replace state={{ from: location.pathname + location.search }} />
  }
  return <Outlet />
}

/** Only internal paths are honoured, so a crafted link cannot redirect elsewhere after sign-in. */
function safeReturnPath(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/sign-in') ? from : '/'
}

export function PublicOnly() {
  const { status } = useSession()
  const location = useLocation()
  // Signing in flips the session to authenticated before the form's own redirect runs; send people where they were going.
  if (status === 'authenticated') return <Navigate to={safeReturnPath(location.state)} replace />
  if (status === 'restoring') return <FullPageLoader />
  return <Outlet />
}

/** "/" → the last used practice, or onboarding for brand-new accounts. */
export function HomeRedirect() {
  const firms = useFirms()
  if (firms.isPending) return <FullPageLoader label="Loading your practices" />
  if (firms.isError) {
    return (
      <div className="flex min-h-svh items-center justify-center">
        <ErrorState error={firms.error} title="Could not load your practices" onRetry={() => void firms.refetch()} />
      </div>
    )
  }
  if (!firms.data.length) return <Navigate to="/onboarding" replace />
  const remembered = lastWorkspace.getFirm()
  const firm = firms.data.find((f) => f.id === remembered) ?? firms.data[0]
  return <Navigate to={`/f/${firm.id}`} replace />
}
