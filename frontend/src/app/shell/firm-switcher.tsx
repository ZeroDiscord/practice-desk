import { Check, ChevronsUpDown, Plus } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useFirm } from '@/app/workspace-context'
import { BrandMark } from '@/components/brand'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/components/ui/sidebar'
import { ROLE_LABEL } from '@/lib/format'

export function FirmSwitcher() {
  const { firm, firms } = useFirm()
  const navigate = useNavigate()
  const { isMobile, setOpenMobile } = useSidebar()

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              className="h-11 data-[state=open]:bg-sidebar-accent"
              tooltip={`Practice: ${firm.name}`}
              aria-label={`Practice: ${firm.name}. Switch practice`}
              data-testid="firm-switcher"
            >
              <BrandMark className="size-7" />
              <span className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="truncate text-[13px] font-semibold">{firm.name}</span>
                <span className="truncate text-[11px] text-muted-foreground">{ROLE_LABEL[firm.role]}</span>
              </span>
              <ChevronsUpDown className="ml-auto size-3.5 text-muted-foreground" aria-hidden="true" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-64" align="start" side={isMobile ? 'bottom' : 'right'} sideOffset={isMobile ? 4 : 8}>
            <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">Practices</DropdownMenuLabel>
            {firms.map((item) => (
              <DropdownMenuItem
                key={item.id}
                onSelect={() => {
                  if (isMobile) setOpenMobile(false)
                  if (item.id !== firm.id) navigate(`/f/${item.id}`)
                }}
                className="gap-2"
              >
                <span className="grid min-w-0 flex-1 leading-tight">
                  <span className="truncate text-[13px]">{item.name}</span>
                  <span className="text-[11px] text-muted-foreground">{ROLE_LABEL[item.role]}</span>
                </span>
                {item.id === firm.id && <Check className="size-3.5" aria-label="Current practice" />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => navigate('/onboarding')} className="gap-2 text-[13px]">
              <Plus className="size-4" aria-hidden="true" />
              Create a practice
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
