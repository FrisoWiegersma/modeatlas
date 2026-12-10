import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/utils'

// Watermelon Shimmer Button: a light sweep crosses the button on hover. Restyled as a ModeAtlas header pill.
export function ShimmerButton({ children, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  return (
    <button type="button" className={cn('group relative overflow-hidden', className)} {...props}>
      <span className="relative z-10 flex items-center gap-2">{children}</span>
      <span
        aria-hidden
        className="absolute inset-0 -translate-x-full bg-linear-to-r from-transparent via-primary/12 to-transparent transition-transform duration-700 group-hover:translate-x-full motion-reduce:hidden"
      />
    </button>
  )
}
