import { Check, ChevronsUpDown, Plus, Settings2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useClients } from '@/api/queries'
import { useFirm, useSelectedClient, workspacePaths } from '@/app/workspace-context'
import { ClientAvatar } from '@/components/client-avatar'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from '@/components/ui/command'
import { Kbd } from '@/components/ui/kbd'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/components/ui/sidebar'
import { Skeleton } from '@/components/ui/skeleton'
import { CreateClientDialog } from '@/features/clients/create-client-dialog'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export function ClientSwitcher() {
  const { firm, isAdmin } = useFirm()
  const { client: active } = useSelectedClient()
  const clients = useClients(firm.id)
  const navigate = useNavigate()
  const location = useLocation()
  const { isMobile, setOpenMobile } = useSidebar()
  const [open, setOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)

  // Ctrl/Cmd+K opens the switcher from anywhere in the workspace.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        if (isMobile) setOpenMobile(true)
        setOpen((value) => !value)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isMobile, setOpenMobile])

  const go = (clientId: string) => {
    setOpen(false)
    if (isMobile) setOpenMobile(false)
    if (clientId === active?.id) return
    const ws = { firmId: firm.id, clientId }
    // Keep the user in the same section; document ids never carry across clients.
    navigate(location.pathname.includes('/ask') ? workspacePaths.ask(ws) : workspacePaths.documents(ws))
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <SidebarMenuButton
              size="lg"
              variant="outline"
              className="h-11 bg-background data-[state=open]:bg-sidebar-accent"
              tooltip={active ? `Client: ${active.name}` : 'Choose a client'}
              aria-label={active ? `Client workspace: ${active.name}. Switch client` : 'Choose a client workspace'}
              data-testid="client-switcher"
            >
              {active ? <ClientAvatar name={active.name} /> : <span className="size-6 rounded-md border border-dashed" />}
              <span className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="text-[11px] text-muted-foreground">Client workspace</span>
                <span className="truncate text-[13px] font-medium">{active ? active.name : 'Choose a client'}</span>
              </span>
              <ChevronsUpDown className="ml-auto size-3.5 text-muted-foreground" aria-hidden="true" />
            </SidebarMenuButton>
          </PopoverTrigger>
          <PopoverContent
            className="w-(--radix-popover-trigger-width) min-w-72 p-0"
            align="start"
            side={isMobile ? 'bottom' : 'right'}
            sideOffset={isMobile ? 4 : 8}
          >
            <Command loop>
              <CommandInput placeholder="Switch client…" />
              <CommandList className="max-h-72">
                {clients.isPending ? (
                  <div className="grid gap-2 p-3">
                    <Skeleton className="h-6" />
                    <Skeleton className="h-6" />
                  </div>
                ) : (
                  <>
                    <CommandEmpty>No client matches.</CommandEmpty>
                    <CommandGroup heading={`${firm.name}`}>
                      {(clients.data ?? []).map((client) => (
                        <CommandItem key={client.id} value={`${client.name} ${client.id}`} onSelect={() => go(client.id)}>
                          <ClientAvatar name={client.name} className="size-5 text-[9px]" />
                          <span className="truncate">{client.name}</span>
                          {client.id === active?.id && <Check className="ml-auto size-3.5" aria-label="Current client" />}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </>
                )}
                {isAdmin && (
                  <>
                    <CommandSeparator />
                    <CommandGroup>
                      <CommandItem
                        value="__create"
                        onSelect={() => {
                          setOpen(false)
                          setCreateOpen(true)
                        }}
                      >
                        <Plus className="size-4" aria-hidden="true" />
                        New client workspace
                      </CommandItem>
                      <CommandItem
                        value="__manage"
                        onSelect={() => {
                          setOpen(false)
                          if (isMobile) setOpenMobile(false)
                          navigate(workspacePaths.clients(firm.id))
                        }}
                      >
                        <Settings2 className="size-4" aria-hidden="true" />
                        Manage clients and access
                      </CommandItem>
                    </CommandGroup>
                  </>
                )}
              </CommandList>
              <div className="flex items-center justify-between border-t px-3 py-2 text-[11px] text-muted-foreground">
                <span>Open questions reset on switch</span>
                <Kbd className="whitespace-nowrap">{isMac ? '⌘' : 'Ctrl'} K</Kbd>
              </div>
            </Command>
          </PopoverContent>
        </Popover>
      </SidebarMenuItem>
      <CreateClientDialog open={createOpen} onOpenChange={setCreateOpen} />
    </SidebarMenu>
  )
}
