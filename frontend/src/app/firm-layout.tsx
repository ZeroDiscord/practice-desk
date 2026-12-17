import { useEffect, useMemo } from 'react'
import { Navigate, Outlet, useParams } from 'react-router'
import { useClients, useFirms } from '@/api/queries'
import { AppSidebar } from '@/app/shell/app-sidebar'
import { WorkspaceHeader } from '@/app/shell/workspace-header'
import { FirmContext, WorkspaceContext, useFirm, workspacePaths } from '@/app/workspace-context'
import { MockBanner } from '@/components/mock-banner'
import { EmptyState, ErrorState, FullPageLoader, NoAccess } from '@/components/states'
import { Skeleton } from '@/components/ui/skeleton'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { CreateClientButton } from '@/features/clients/create-client-dialog'
import { lastWorkspace } from '@/lib/last-workspace'
import { ApiError } from '@/api/http'
import { Building } from 'lucide-react'

function readSidebarCookie(): boolean {
  return !document.cookie.split('; ').some((c) => c === 'sidebar_state=false')
}

/** /f/:firmId: verifies membership, then renders the sidebar shell. */
export function FirmLayout() {
  const { firmId = '' } = useParams()
  const firms = useFirms()
  const firm = firms.data?.find((f) => f.id === firmId)

  useEffect(() => {
    if (firm) lastWorkspace.setFirm(firm.id)
  }, [firm])

  const value = useMemo(
    () => (firm && firms.data ? { firm, firms: firms.data, isAdmin: firm.role === 'owner' || firm.role === 'admin' } : null),
    [firm, firms.data],
  )

  if (firms.isPending) return <FullPageLoader label="Loading practice" />
  if (firms.isError) {
    return (
      <div className="flex min-h-svh items-center justify-center">
        <ErrorState error={firms.error} title="Could not load your practices" onRetry={() => void firms.refetch()} />
      </div>
    )
  }
  if (!value) {
    return (
      <div className="flex min-h-svh flex-col">
        <MockBanner />
        <NoAccess
          title="You don't have access to this practice"
          description="This link belongs to a practice you are not a member of. Signing up never grants access to another firm."
        />
      </div>
    )
  }

  return (
    <FirmContext.Provider value={value}>
      <SidebarProvider defaultOpen={readSidebarCookie()}>
        <a
          href="#main"
          className="sr-only z-50 rounded-md bg-background px-3 py-2 text-[13px] shadow-md focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          Skip to content
        </a>
        <AppSidebar />
        <SidebarInset id="main" className="h-svh min-w-0 overflow-hidden">
          <MockBanner />
          <Outlet />
        </SidebarInset>
      </SidebarProvider>
    </FirmContext.Provider>
  )
}

/** /f/:firmId/c/:clientId: the client must be visible to this member. */
export function WorkspaceLayout() {
  const { firm } = useFirm()
  const { clientId = '' } = useParams()
  const clients = useClients(firm.id)
  const client = clients.data?.find((c) => c.id === clientId)

  useEffect(() => {
    if (client) lastWorkspace.setClient(firm.id, client.id)
  }, [client, firm.id])

  const value = useMemo(
    () => (client ? { firm, client, ws: { firmId: firm.id, clientId: client.id } } : null),
    [client, firm],
  )

  if (clients.isPending) {
    return (
      <>
        <WorkspaceHeader />
        <div className="grid gap-3 p-6">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-64 w-full" />
        </div>
      </>
    )
  }
  if (clients.isError) {
    if (clients.error instanceof ApiError && clients.error.isAccessDenied) return <NoAccess />
    return <ErrorState error={clients.error} onRetry={() => void clients.refetch()} />
  }
  if (!value) {
    return (
      <>
        <WorkspaceHeader />
        <NoAccess />
      </>
    )
  }
  return (
    <WorkspaceContext.Provider value={value}>
      {/* Keyed by client: every page-level state (chat, filters, selection) resets on switch. */}
      <Outlet key={`${firm.id}:${client?.id}`} />
    </WorkspaceContext.Provider>
  )
}

/** /f/:firmId index: jump to the last client, or explain what to do next. */
export function FirmHome() {
  const { firm, isAdmin } = useFirm()
  const clients = useClients(firm.id)

  if (clients.isPending) {
    return (
      <>
        <WorkspaceHeader />
        <div className="grid gap-3 p-6">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-40 w-full" />
        </div>
      </>
    )
  }
  if (clients.isError) return <ErrorState error={clients.error} onRetry={() => void clients.refetch()} />
  if (clients.data.length) {
    const remembered = lastWorkspace.getClient(firm.id)
    const target = clients.data.find((c) => c.id === remembered) ?? clients.data[0]
    return <Navigate to={workspacePaths.documents({ firmId: firm.id, clientId: target.id })} replace />
  }
  return (
    <>
      <WorkspaceHeader />
      <EmptyState
        className="flex-1"
        icon={Building}
        title={isAdmin ? 'Create your first client workspace' : 'No client workspaces yet'}
        description={
          isAdmin
            ? 'Each client gets an isolated workspace for its documents, extracted data and questions.'
            : 'You have not been assigned to a client in this practice. Ask a practice owner or admin to assign you.'
        }
        action={isAdmin ? <CreateClientButton /> : undefined}
      />
    </>
  )
}
