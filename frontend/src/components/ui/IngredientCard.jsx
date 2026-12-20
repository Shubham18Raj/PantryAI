import { AlertCircle, CheckCircle2, Clock } from 'lucide-react'

const STATUS_META = {
  expired: {
    label: 'Expired',
    className: 'bg-[var(--status-danger-soft)] text-[var(--status-danger)]',
    Icon: AlertCircle,
  },
  expiring_soon: {
    label: 'Expiring soon',
    className: 'bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)]',
    Icon: Clock,
  },
  fresh: {
    label: 'Fresh',
    className: 'bg-[var(--status-success-soft)] text-[var(--status-success)]',
    Icon: CheckCircle2,
  },
}

export function IngredientCard({ ingredient, onUse }) {
  const status = STATUS_META[ingredient.status] || STATUS_META.expiring_soon
  const StatusIcon = status.Icon

  return (
    <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[var(--bg-subtle)]/70 border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors duration-200">
      <div className="flex items-center gap-3 min-w-0">
        <div
          className="w-10 h-10 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center text-lg shrink-0"
          aria-hidden="true"
        >
          {ingredient.emoji}
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
            {ingredient.name}
          </p>
          <p className="text-xs text-[var(--text-muted)] truncate">
            {ingredient.quantity} · {ingredient.category}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <span
          className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full whitespace-nowrap ${status.className}`}
        >
          <StatusIcon className="w-3 h-3" aria-hidden="true" />
          {ingredient.expiryLabel}
        </span>
        {onUse ? (
          <button
            type="button"
            onClick={() => onUse(ingredient)}
            className="hidden sm:inline-flex h-7 px-2.5 items-center rounded-lg text-xs font-semibold text-[var(--brand-primary)] bg-[var(--brand-primary-soft)] hover:opacity-90 cursor-pointer transition-opacity"
          >
            Find recipe
          </button>
        ) : null}
      </div>
    </div>
  )
}
