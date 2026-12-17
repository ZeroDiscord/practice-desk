import { cn } from '@/lib/utils'

export function BrandMark({ className }: { className?: string }) {
  return (
    <img src="/favicon.svg" alt="" className={cn('size-7 shrink-0', className)} />
  )
}

export function Brand({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2 text-[15px] font-semibold tracking-tight', className)}>
      <BrandMark />
      <span className="group-data-[collapsible=icon]:hidden">Practice Desk</span>
    </span>
  )
}
