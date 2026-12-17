import { cn } from '@/lib/utils'

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn('size-6 shrink-0', className)}>
      <rect width="32" height="32" rx="7" className="fill-primary" />
      <path d="M10 8.5h8.2c3.3 0 5.8 2.3 5.8 5.5s-2.5 5.5-5.8 5.5H14v4h-4z" fill="#fff" />
      <path d="M14 12.3v3.4h4c1.1 0 1.9-.7 1.9-1.7s-.8-1.7-1.9-1.7z" className="fill-primary" />
    </svg>
  )
}

export function Brand({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2 text-[15px] font-semibold tracking-tight', className)}>
      <BrandMark />
      Practice Desk
    </span>
  )
}
