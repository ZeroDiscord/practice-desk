import { ArrowUpRight, Building, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { useClients, useFirmMembers } from '@/api/queries'
import type { Client } from '@/api/types'
import { WorkspaceHeader } from '@/app/shell/workspace-header'
import { useFirm, workspacePaths } from '@/app/workspace-context'
import { ClientAvatar } from '@/components/client-avatar'
import { EmptyState, ErrorState, NoAccess } from '@/components/states'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatDate, initials, ROLE_LABEL } from '@/lib/format'
import { assignedMemberIds } from './assignment'
import { AddMemberButton } from './add-member-dialog'
import { AssignMemberDialog } from './assign-member-dialog'
import { CreateClientButton } from './create-client-dialog'

export function ClientsPage() {
  const { firm, isAdmin } = useFirm()
  const clients = useClients(firm.id)
  const members = useFirmMembers(firm.id, isAdmin)
  const [assignTarget, setAssignTarget] = useState<Client | null>(null)

  if (!isAdmin) {
    return (
      <>
        <WorkspaceHeader crumbs={[{ label: 'Clients and access' }]} />
        <NoAccess
          title="Only owners and admins manage clients"
          description="Ask a practice owner or admin to create client workspaces or change who is assigned to them."
        />
      </>
    )
  }

  const memberById = new Map((members.data ?? []).map((m) => [m.user_id, m]))
  // The API may not report these; hide the columns rather than show a column of dashes.
  const showDocumentCount = !!clients.data?.some((c) => c.document_count !== null)
  const showCreated = !!clients.data?.some((c) => !!c.created_at)

  return (
    <>
      <WorkspaceHeader crumbs={[{ label: 'Clients and access' }]} actions={<CreateClientButton />} />
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto" data-testid="page-scroll">
      <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
        <div className="mb-5">
          <h1 className="text-[17px] font-semibold tracking-tight">Clients and access</h1>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            Each client is an isolated workspace. Accountants and client users only see the clients they are assigned to.
          </p>
        </div>

        <section aria-labelledby="clients-heading" className="overflow-hidden rounded-lg border">
          <h2 id="clients-heading" className="sr-only">
            Clients
          </h2>
          {clients.isPending ? (
            <div className="grid gap-2 p-4">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-9" />
              ))}
            </div>
          ) : clients.isError ? (
            <ErrorState error={clients.error} onRetry={() => void clients.refetch()} />
          ) : clients.data.length === 0 ? (
            <EmptyState
              icon={Building}
              title="No clients yet"
              description="Create a client workspace, then assign the accountants who work on it."
              action={<CreateClientButton />}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-subtle hover:bg-subtle">
                  <TableHead className="h-9 text-[12px]">Client</TableHead>
                  <TableHead className="h-9 text-[12px]">Assigned members</TableHead>
                  {showDocumentCount && (
                    <TableHead className="hidden h-9 text-right text-[12px] sm:table-cell">Documents</TableHead>
                  )}
                  {showCreated && <TableHead className="hidden h-9 text-[12px] md:table-cell">Created</TableHead>}
                  <TableHead className="h-9 w-0" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {clients.data.map((client) => {
                  const assignedIds = assignedMemberIds(client, members.data)
                  const assigned = (assignedIds ?? []).map((id) => memberById.get(id)).filter((m) => !!m)
                  return (
                    <TableRow key={client.id} className="text-[13px]">
                      <TableCell className="py-2">
                        <Link
                          to={workspacePaths.documents({ firmId: firm.id, clientId: client.id })}
                          className="inline-flex items-center gap-2 font-medium hover:underline"
                        >
                          <ClientAvatar name={client.name} />
                          {client.name}
                          <ArrowUpRight className="size-3 text-muted-foreground" aria-hidden="true" />
                        </Link>
                      </TableCell>
                      <TableCell className="py-2">
                        {assignedIds === null ? (
                          <span className="text-muted-foreground">Not reported by API</span>
                        ) : assigned.length === 0 ? (
                          <span className="text-muted-foreground">Owners and admins only</span>
                        ) : (
                          <div className="flex -space-x-1.5">
                            {assigned.map((member) => (
                              <Tooltip key={member.user_id}>
                                <TooltipTrigger asChild>
                                  <Avatar className="size-6 border-2 border-background">
                                    <AvatarFallback className="bg-muted text-[10px] font-medium">
                                      {initials(member.full_name ?? member.email)}
                                    </AvatarFallback>
                                  </Avatar>
                                </TooltipTrigger>
                                <TooltipContent>
                                  {member.full_name ?? member.email} · {ROLE_LABEL[member.role]}
                                </TooltipContent>
                              </Tooltip>
                            ))}
                          </div>
                        )}
                      </TableCell>
                      {showDocumentCount && (
                        <TableCell className="tabular hidden py-2 text-right text-muted-foreground sm:table-cell">
                          {client.document_count ?? '—'}
                        </TableCell>
                      )}
                      {showCreated && (
                        <TableCell className="hidden py-2 text-muted-foreground md:table-cell">{formatDate(client.created_at)}</TableCell>
                      )}
                      <TableCell className="py-2 text-right">
                        <Button variant="outline" size="sm" onClick={() => setAssignTarget(client)}>
                          <UserPlus aria-hidden="true" />
                          Assign
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </section>

        <section aria-labelledby="members-heading" className="mt-8">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="members-heading" className="text-[14px] font-semibold">
                Practice members
              </h2>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                People in {firm.name}. Membership never extends to other practices.
              </p>
            </div>
            <AddMemberButton />
          </div>
          <div className="mt-3 overflow-hidden rounded-lg border">
            {members.isPending ? (
              <div className="grid gap-2 p-4">
                <Skeleton className="h-8" />
                <Skeleton className="h-8" />
              </div>
            ) : members.isError ? (
              <ErrorState error={members.error} onRetry={() => void members.refetch()} />
            ) : (
              <ul className="divide-y">
                {members.data.map((member) => (
                  <li key={member.user_id} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                    <Avatar className="size-7">
                      <AvatarFallback className="bg-muted text-[11px] font-medium">
                        {initials(member.full_name ?? member.email)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{member.full_name ?? member.email}</p>
                      <p className="truncate text-[12px] text-muted-foreground">{member.email}</p>
                    </div>
                    <span className="rounded-full border px-2 py-0.5 text-[12px] text-muted-foreground">{ROLE_LABEL[member.role]}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="mt-2 text-[12px] text-muted-foreground">
            People sign up for their own account first; there are no email invitations.
          </p>
        </section>
      </div>
      </div>
      <AssignMemberDialog
        client={assignTarget}
        members={members.data ?? []}
        open={!!assignTarget}
        onOpenChange={(open) => !open && setAssignTarget(null)}
      />
    </>
  )
}
