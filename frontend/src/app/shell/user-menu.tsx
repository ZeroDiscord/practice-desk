import { ChevronsUpDown, LogOut } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useSession } from '@/auth/session'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/components/ui/sidebar'
import { initials } from '@/lib/format'

export function UserMenu() {
  const { user, signOut } = useSession()
  const { isMobile } = useSidebar()
  const navigate = useNavigate()
  const name = user?.full_name || user?.email || 'Account'

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" className="h-11 data-[state=open]:bg-sidebar-accent" tooltip={name} data-testid="user-menu">
              <Avatar className="size-7 rounded-full">
                <AvatarFallback className="bg-sidebar-accent text-[11px] font-medium">{initials(name)}</AvatarFallback>
              </Avatar>
              <span className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="truncate text-[13px] font-medium">{name}</span>
                <span className="truncate text-[11px] text-muted-foreground">{user?.email}</span>
              </span>
              <ChevronsUpDown className="ml-auto size-3.5 text-muted-foreground" aria-hidden="true" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-60" side={isMobile ? 'top' : 'right'} align="end" sideOffset={isMobile ? 4 : 8}>
            <DropdownMenuLabel className="grid leading-tight font-normal">
              <span className="truncate text-[13px] font-medium">{name}</span>
              <span className="truncate text-[12px] text-muted-foreground">{user?.email}</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="gap-2 text-[13px]"
              onSelect={async () => {
                await signOut()
                navigate('/sign-in', { replace: true })
              }}
            >
              <LogOut className="size-4" aria-hidden="true" />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
