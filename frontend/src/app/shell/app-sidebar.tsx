import { Brand } from '@/components/brand'
import { FileText, MessagesSquare, Users } from 'lucide-react'
import { NavLink, useLocation } from 'react-router'
import { useDocuments } from '@/api/queries'
import { useFirm, useSelectedClient, workspacePaths } from '@/app/workspace-context'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
  useSidebar,
} from '@/components/ui/sidebar'
import type { WorkspaceRef } from '@/api/types'
import { ClientSwitcher } from './client-switcher'
import { FirmSwitcher } from './firm-switcher'
import { UserMenu } from './user-menu'

function DocumentCount({ ws }: { ws: WorkspaceRef }) {
  const documents = useDocuments(ws)
  if (!documents.data) return null
  const processing = documents.data.filter((d) => d.status !== 'ready' && d.status !== 'failed').length
  return (
    <SidebarMenuBadge className="tabular text-[11px] font-normal text-muted-foreground">
      {processing > 0 ? (
        <span className="inline-flex items-center gap-1" title={`${processing} processing`}>
          <span className="status-pulse size-1.5 rounded-full bg-primary" aria-hidden="true" />
          {documents.data.length}
        </span>
      ) : (
        documents.data.length
      )}
    </SidebarMenuBadge>
  )
}

export function AppSidebar() {
  const { firm, isAdmin } = useFirm()
  const { ws } = useSelectedClient()
  const location = useLocation()
  const { isMobile, setOpenMobile } = useSidebar()
  const close = () => isMobile && setOpenMobile(false)

  const onDocuments = !!ws && location.pathname.startsWith(workspacePaths.documents(ws))
  const onAsk = !!ws && location.pathname.startsWith(workspacePaths.ask(ws))
  const onClients = location.pathname.startsWith(workspacePaths.clients(firm.id))

  return (
    <Sidebar collapsible="icon" aria-label="Workspace navigation">
      <SidebarHeader className="gap-2 pt-3">
        <Brand className="h-8 px-2 group-data-[collapsible=icon]:px-0.5" />
        <FirmSwitcher />
        <ClientSwitcher />
      </SidebarHeader>
      <SidebarContent>
        {ws && (
          <SidebarGroup>
            <SidebarGroupLabel>Workspace</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={onDocuments} tooltip="Documents">
                    <NavLink to={workspacePaths.documents(ws)} onClick={close}>
                      <FileText aria-hidden="true" />
                      <span>Documents</span>
                    </NavLink>
                  </SidebarMenuButton>
                  <DocumentCount ws={ws} />
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={onAsk} tooltip="Ask">
                    <NavLink to={workspacePaths.ask(ws)} onClick={close}>
                      <MessagesSquare aria-hidden="true" />
                      <span>Ask</span>
                    </NavLink>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {isAdmin && (
          <>
            {ws && <SidebarSeparator className="mx-3 data-[orientation=horizontal]:w-auto" />}
            <SidebarGroup>
              <SidebarGroupLabel>Practice</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={onClients} tooltip="Clients and access">
                      <NavLink to={workspacePaths.clients(firm.id)} onClick={close}>
                        <Users aria-hidden="true" />
                        <span>Clients and access</span>
                      </NavLink>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </>
        )}
      </SidebarContent>
      <SidebarFooter className="pb-3">
        <UserMenu />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
