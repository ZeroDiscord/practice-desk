import { AlertTriangle, Loader2, RotateCw, ShieldX, WifiOff, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { ApiError } from '@/api/http'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: LucideIcon
  title: string
  description?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-14 text-center', className)}>
      <div className="mb-3 flex size-10 items-center justify-center rounded-lg border bg-background shadow-xs">
        <Icon className="size-[18px] text-muted-foreground" aria-hidden="true" />
      </div>
      <h3 className="text-sm font-medium">{title}</h3>
      {description && <p className="mt-1 max-w-sm text-[13px] text-muted-foreground">{description}</p>}
      {action && <div className="mt-4 flex items-center gap-2">{action}</div>}
    </div>
  )
}

export function ErrorState({
  error,
  title = 'Something went wrong',
  onRetry,
  className,
}: {
  error: unknown
  title?: string
  onRetry?: () => void
  className?: string
}) {
  const network = error instanceof ApiError && error.isNetwork
  const message = error instanceof Error ? error.message : 'An unexpected error occurred.'
  return (
    <div role="alert" className={cn('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      <div className="mb-3 flex size-10 items-center justify-center rounded-lg border border-destructive/20 bg-danger-soft">
        {network ? (
          <WifiOff className="size-[18px] text-destructive" aria-hidden="true" />
        ) : (
          <AlertTriangle className="size-[18px] text-destructive" aria-hidden="true" />
        )}
      </div>
      <h3 className="text-sm font-medium">{network ? 'Connection problem' : title}</h3>
      <p className="mt-1 max-w-sm text-[13px] text-muted-foreground">{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>
          <RotateCw aria-hidden="true" />
          Try again
        </Button>
      )}
    </div>
  )
}

export function NoAccess({
  title = "You don't have access to this workspace",
  description = 'It may belong to another practice, or you have not been assigned to this client. Ask a practice owner or admin to assign you.',
  homeHref = '/',
}: {
  title?: string
  description?: string
  homeHref?: string
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-20 text-center" data-testid="no-access">
      <div className="mb-3 flex size-10 items-center justify-center rounded-lg border bg-background shadow-xs">
        <ShieldX className="size-[18px] text-muted-foreground" aria-hidden="true" />
      </div>
      <h2 className="text-[15px] font-semibold">{title}</h2>
      <p className="mt-1.5 max-w-md text-[13px] text-muted-foreground">{description}</p>
      <Button asChild variant="outline" size="sm" className="mt-5">
        <Link to={homeHref}>Go to my workspaces</Link>
      </Button>
    </div>
  )
}

export function FullPageLoader({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex min-h-svh items-center justify-center" role="status" aria-live="polite">
      <Loader2 className="size-5 animate-[spin_0.7s_linear_infinite] text-muted-foreground" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </div>
  )
}
