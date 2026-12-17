import { MockBanner } from '@/components/mock-banner'
import { Fragment, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useFirm, useOptionalWorkspace, workspacePaths } from '@/app/workspace-context'
import { ClientAvatar } from '@/components/client-avatar'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger } from '@/components/ui/sidebar'

export interface Crumb {
  label: string
  to?: string
}

/**
 * The top bar of every firm page. The practice and client always lead the
 * breadcrumb so the active tenant and workspace are never ambiguous.
 */
export function WorkspaceHeader({ crumbs = [], actions }: { crumbs?: Crumb[]; actions?: ReactNode }) {
  const { firm } = useFirm()
  const workspace = useOptionalWorkspace()

  return (
    <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 border-b glass-bar px-4">
      <SidebarTrigger className="-ml-0.5 text-muted-foreground" />
      <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
      <Breadcrumb className="min-w-0 flex-1">
        <BreadcrumbList className="flex-nowrap text-[13px] sm:gap-1.5">
          <BreadcrumbItem className="hidden min-w-0 xl:inline-flex">
            <span className="truncate text-muted-foreground" data-testid="active-firm">
              {firm.name}
            </span>
          </BreadcrumbItem>
          {workspace && (
            <>
              <BreadcrumbSeparator className="hidden xl:block" />
              <BreadcrumbItem className="min-w-0">
                <BreadcrumbLink asChild>
                  <Link
                    to={workspacePaths.documents(workspace.ws)}
                    className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground"
                    data-testid="active-client"
                  >
                    <ClientAvatar name={workspace.client.name} className="size-[18px] rounded-[5px] text-[8px]" />
                    <span className="truncate">{workspace.client.name}</span>
                  </Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
            </>
          )}
          {crumbs.map((crumb, index) => (
            <Fragment key={`${crumb.label}-${index}`}>
              <BreadcrumbSeparator className={workspace && !crumb.to ? 'hidden sm:block' : undefined} />
              <BreadcrumbItem className={workspace && !crumb.to ? 'sr-only sm:not-sr-only sm:min-w-0' : 'min-w-0'}>
                {crumb.to && index < crumbs.length - 1 ? (
                  <BreadcrumbLink asChild>
                    <Link to={crumb.to} className="truncate">
                      {crumb.label}
                    </Link>
                  </BreadcrumbLink>
                ) : (
                  <BreadcrumbPage className="truncate">{crumb.label}</BreadcrumbPage>
                )}
              </BreadcrumbItem>
            </Fragment>
          ))}
        </BreadcrumbList>
      </Breadcrumb>
      <MockBanner />
      {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
    </header>
  )
}
