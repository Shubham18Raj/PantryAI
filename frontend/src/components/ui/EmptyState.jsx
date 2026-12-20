import { Button } from './Button'

export function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
  className = '',
}) {
  return (
    <div
      className={`surface-card rounded-2xl p-8 sm:p-10 text-center flex flex-col items-center justify-center ${className}`}
    >
      {Icon ? (
        <div className="w-12 h-12 rounded-2xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center mb-4">
          <Icon className="w-6 h-6" aria-hidden="true" />
        </div>
      ) : null}
      <h3 className="text-base font-semibold text-[var(--text-primary)]">
        {title}
      </h3>
      {description ? (
        <p className="text-sm text-[var(--text-secondary)] max-w-sm mt-1.5 leading-relaxed">
          {description}
        </p>
      ) : null}
      {actionLabel && onAction ? (
        <Button onClick={onAction} variant="primary" size="sm" className="mt-5">
          {actionLabel}
        </Button>
      ) : null}
    </div>
  )
}
