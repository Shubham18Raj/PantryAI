import { Leaf } from 'lucide-react'
import { Skeleton } from './Skeleton'

export function PageLoader({ fullScreen = false, label = 'Loading page…' }) {
  if (fullScreen) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col items-center justify-center px-6 transition-colors duration-200"
      >
        <div className="flex flex-col items-center gap-4 animate-fade-in-up">
          <div className="relative">
            <div className="w-14 h-14 rounded-2xl bg-[var(--brand-primary)] text-[var(--brand-primary-fg)] flex items-center justify-center shadow-md">
              <Leaf className="w-7 h-7" aria-hidden="true" />
            </div>
            <span
              aria-hidden="true"
              className="absolute -inset-1.5 rounded-[20px] border-2 border-[var(--brand-primary)]/25 border-t-[var(--brand-primary)] animate-spin"
            />
          </div>
          <div className="text-center space-y-1">
            <p className="text-base font-bold tracking-tight text-[var(--text-primary)]">
              Pantry<span className="text-[var(--brand-primary)]">AI</span>
            </p>
            <p className="text-xs text-[var(--text-secondary)]">{label}</p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      className="space-y-6 animate-fade-in-up"
    >
      <span className="sr-only">{label}</span>
      <div className="space-y-2.5">
        <Skeleton className="h-8 w-56 rounded-xl" />
        <Skeleton className="h-4 w-80 max-w-full rounded-lg" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Skeleton className="h-28 rounded-2xl" />
        <Skeleton className="h-28 rounded-2xl" />
        <Skeleton className="h-28 rounded-2xl" />
        <Skeleton className="h-28 rounded-2xl" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Skeleton className="lg:col-span-7 h-64 rounded-2xl" />
        <Skeleton className="lg:col-span-5 h-64 rounded-2xl" />
      </div>
    </div>
  )
}
