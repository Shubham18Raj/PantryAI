import { AlertTriangle, Plus } from 'lucide-react'
import { formatCategoryLabel } from '../pantry/pantryConstants'
import { getCategoryVisual } from './ingredientVisuals'

export function IngredientCatalogCard({ ingredient, onView, onAddToPantry }) {
  const visual = getCategoryVisual(ingredient.category)
  const CategoryIcon = visual.Icon
  const aliases = Array.isArray(ingredient.aliases) ? ingredient.aliases : []
  const allergens = Array.isArray(ingredient.allergens)
    ? ingredient.allergens
    : []
  const visibleAliases = aliases.slice(0, 3)
  const extraAliasCount = Math.max(0, aliases.length - visibleAliases.length)

  return (
    <article className="surface-card surface-card-hover rounded-2xl p-4 sm:p-5 flex flex-col h-full">
      <div className="flex items-start justify-between gap-3">
        <div
          className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${visual.bg} ${visual.text} ${visual.border}`}
          aria-hidden="true"
        >
          <CategoryIcon className="w-5 h-5" />
        </div>
        <span className="text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
          {formatCategoryLabel(ingredient.category)}
        </span>
      </div>

      <div className="mt-4 flex-1">
        <h3 className="text-[15px] font-bold text-[var(--text-primary)] leading-snug break-words">
          {ingredient.name}
        </h3>
        <p className="text-xs text-[var(--text-muted)] mt-1 capitalize">
          {ingredient.unitType} · Default: {ingredient.defaultUnit}
        </p>

        {visibleAliases.length > 0 ? (
          <p className="text-xs text-[var(--text-secondary)] mt-2.5 line-clamp-2 leading-relaxed">
            <span className="font-medium text-[var(--text-muted)]">
              Also known as:{' '}
            </span>
            {visibleAliases.join(', ')}
            {extraAliasCount > 0 ? ` +${extraAliasCount} more` : ''}
          </p>
        ) : null}

        {allergens.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 mt-3">
            {allergens.map((allergen) => (
              <span
                key={allergen}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)]"
              >
                <AlertTriangle className="w-2.5 h-2.5" aria-hidden="true" />
                {allergen}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-2 pt-3.5 mt-4 border-t border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={() => onView(ingredient)}
          className="text-xs font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] rounded"
        >
          View details
        </button>

        <button
          type="button"
          onClick={() => onAddToPantry(ingredient)}
          aria-label={`Add ${ingredient.name} to My Pantry`}
          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-semibold bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] hover:opacity-90 cursor-pointer transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          Add
        </button>
      </div>
    </article>
  )
}
