import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  PackageMinus,
  Pencil,
  Trash2,
} from 'lucide-react'
import {
  formatCategoryLabel,
  formatExpiryDate,
  formatQuantity,
  getExpiryRelativeLabel,
} from './pantryConstants'

const EXPIRY_STYLE_MAP = {
  expired: {
    badge: 'bg-[var(--status-danger-soft)] text-[var(--status-danger)]',
    Icon: AlertCircle,
  },
  expiring_soon: {
    badge: 'bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)]',
    Icon: Clock,
  },
  fresh: {
    badge: 'bg-[var(--status-success-soft)] text-[var(--status-success)]',
    Icon: CheckCircle2,
  },
  no_expiry: {
    badge: 'bg-[var(--bg-subtle)] text-[var(--text-muted)]',
    Icon: CalendarClock,
  },
}

export function PantryItemCard({ item, onEdit, onDelete }) {
  const statusStyle =
    EXPIRY_STYLE_MAP[item.expiryStatus] || EXPIRY_STYLE_MAP.no_expiry
  const StatusIcon = statusStyle.Icon
  const ingredient = item.ingredient || {}
  const allergens = Array.isArray(ingredient.allergens)
    ? ingredient.allergens
    : []

  return (
    <article className="surface-card surface-card-hover rounded-2xl p-5 flex flex-col gap-4 h-full">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--brand-sage)]">
              {formatCategoryLabel(ingredient.category)}
            </span>
            {item.isLowStock ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--status-warning-soft)] text-[var(--status-warning)]">
                <PackageMinus className="w-3 h-3" aria-hidden="true" />
                Low stock
              </span>
            ) : null}
          </div>
          <h3 className="text-base font-bold text-[var(--text-primary)] leading-snug break-words">
            {ingredient.name || 'Unnamed ingredient'}
          </h3>
        </div>

        <div className="text-right shrink-0">
          <p className="text-lg font-bold tracking-tight text-[var(--text-primary)] leading-none">
            {formatQuantity(item.quantity)}
            <span className="text-xs font-semibold text-[var(--text-secondary)] ml-1">
              {item.unit}
            </span>
          </p>
          {item.lowStockThreshold !== null &&
          item.lowStockThreshold !== undefined ? (
            <p className="text-[11px] text-[var(--text-muted)] mt-1">
              Alert ≤ {formatQuantity(item.lowStockThreshold)} {item.unit}
            </p>
          ) : null}
        </div>
      </div>

      {/* Expiry & Allergens */}
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${statusStyle.badge}`}
        >
          <StatusIcon className="w-3.5 h-3.5" aria-hidden="true" />
          {getExpiryRelativeLabel(item)}
        </span>
        <span className="text-xs text-[var(--text-muted)]">
          {formatExpiryDate(item.expiryDate)}
        </span>
      </div>

      {item.notes ? (
        <p className="text-xs text-[var(--text-secondary)] bg-[var(--bg-subtle)]/70 rounded-xl px-3 py-2 leading-relaxed break-words">
          {item.notes}
        </p>
      ) : null}

      {allergens.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {allergens.map((allergen) => (
            <span
              key={allergen}
              className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-md bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)]"
            >
              {allergen}
            </span>
          ))}
        </div>
      ) : null}

      <div className="flex items-center justify-end gap-2 pt-3 mt-auto border-t border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={() => onEdit(item)}
          aria-label={`Edit ${ingredient.name || 'pantry item'}`}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
        >
          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
          Edit
        </button>
        <button
          type="button"
          onClick={() => onDelete(item)}
          aria-label={`Delete ${ingredient.name || 'pantry item'}`}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold text-[var(--status-danger)] bg-[var(--status-danger-soft)] hover:opacity-90 cursor-pointer transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--status-danger)]"
        >
          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          Delete
        </button>
      </div>
    </article>
  )
}
