import { useEffect } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  Loader2,
  Plus,
  RefreshCw,
  Scale,
  X,
} from 'lucide-react'
import { useIngredientDetail } from '../../hooks/useIngredients'
import { Button } from '../ui/Button'
import {
  formatCategoryLabel,
  getPantryErrorMessage,
} from '../pantry/pantryConstants'
import { getCategoryVisual } from './ingredientVisuals'

export function IngredientDetailModal({
  ingredientSummary,
  isAuthenticated,
  onClose,
  onAddToPantry,
}) {
  const ingredientId = ingredientSummary?.id || ''
  const detailQuery = useIngredientDetail(ingredientId, {
    enabled: Boolean(ingredientId),
  })

  useEffect(() => {
    if (!ingredientSummary) return undefined
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [ingredientSummary, onClose])

  if (!ingredientSummary) return null

  const detail = detailQuery.data?.data || ingredientSummary
  const visual = getCategoryVisual(detail.category)
  const CategoryIcon = visual.Icon

  const aliases = Array.isArray(detail.aliases) ? detail.aliases : []
  const allergens = Array.isArray(detail.allergens) ? detail.allergens : []
  const supportedUnits = Array.isArray(detail.supportedUnits)
    ? detail.supportedUnits
    : []
  const conversions =
    detail.unitConversions && typeof detail.unitConversions === 'object'
      ? Object.entries(detail.unitConversions)
      : []

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ingredient-detail-title"
    >
      <div
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-lg max-h-[90vh] overflow-y-auto surface-card rounded-2xl p-5 sm:p-6 space-y-5 animate-fade-in-up">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0 ${visual.bg} ${visual.text} ${visual.border}`}
              aria-hidden="true"
            >
              <CategoryIcon className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--brand-sage)]">
                {formatCategoryLabel(detail.category)}
              </span>
              <h2
                id="ingredient-detail-title"
                className="text-xl font-bold tracking-tight text-[var(--text-primary)] leading-snug break-words"
              >
                {detail.name}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close ingredient details"
            className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Loading / Error State for Detail Endpoint */}
        {detailQuery.isLoading ? (
          <div className="py-8 flex flex-col items-center justify-center gap-2 text-sm text-[var(--text-muted)]">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--brand-primary)]" aria-hidden="true" />
            <span>Loading full ingredient details…</span>
          </div>
        ) : detailQuery.isError ? (
          <div
            role="alert"
            className="p-4 rounded-xl bg-[var(--status-danger-soft)] text-sm text-[var(--status-danger)] flex items-start justify-between gap-3"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4.5 h-4.5 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{getPantryErrorMessage(detailQuery.error)}</span>
            </div>
            <button
              type="button"
              onClick={() => detailQuery.refetch()}
              className="inline-flex items-center gap-1 text-xs font-semibold underline cursor-pointer shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Unit Overview */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="p-3 rounded-xl bg-[var(--bg-subtle)]/80 border border-[var(--border-subtle)]">
                <p className="text-[11px] font-medium text-[var(--text-muted)]">
                  Unit type
                </p>
                <p className="text-sm font-bold text-[var(--text-primary)] capitalize mt-0.5">
                  {detail.unitType}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-subtle)]/80 border border-[var(--border-subtle)]">
                <p className="text-[11px] font-medium text-[var(--text-muted)]">
                  Canonical
                </p>
                <p className="text-sm font-bold text-[var(--text-primary)] mt-0.5">
                  {detail.canonicalUnit}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-subtle)]/80 border border-[var(--border-subtle)]">
                <p className="text-[11px] font-medium text-[var(--text-muted)]">
                  Default
                </p>
                <p className="text-sm font-bold text-[var(--text-primary)] mt-0.5">
                  {detail.defaultUnit}
                </p>
              </div>
            </div>

            {/* Aliases */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Aliases
              </h3>
              {aliases.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {aliases.map((alias) => (
                    <span
                      key={alias}
                      className="px-2.5 py-1 rounded-full text-xs font-medium bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)]"
                    >
                      {alias}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[var(--text-muted)]">
                  No alternative names listed.
                </p>
              )}
            </div>

            {/* Allergens */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Allergens
              </h3>
              {allergens.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {allergens.map((allergen) => (
                    <span
                      key={allergen}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)]"
                    >
                      <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                      {allergen}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[var(--text-muted)]">
                  No declared allergens on this ingredient record.
                </p>
              )}
            </div>

            {/* Supported Units */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
                <Scale className="w-3.5 h-3.5" aria-hidden="true" />
                Supported units
              </h3>
              {supportedUnits.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {supportedUnits.map((unit) => (
                    <span
                      key={unit}
                      className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]"
                    >
                      {unit}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[var(--text-muted)]">
                  No supported units returned.
                </p>
              )}
            </div>

            {/* Explicit Unit Conversions */}
            {conversions.length > 0 ? (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Unit conversions (to {detail.canonicalUnit})
                </h3>
                <div className="rounded-xl border border-[var(--border-subtle)] overflow-hidden divide-y divide-[var(--border-subtle)]">
                  {conversions.map(([unitKey, factor]) => (
                    <div
                      key={unitKey}
                      className="flex items-center justify-between px-3.5 py-2 text-xs bg-[var(--bg-subtle)]/40"
                    >
                      <span className="font-semibold text-[var(--text-primary)]">
                        1 {unitKey}
                      </span>
                      <span className="text-[var(--text-secondary)]">
                        = {factor} {detail.canonicalUnit}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[var(--border-subtle)]">
          <Button variant="secondary" size="md" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            size="md"
            onClick={() => onAddToPantry(detail)}
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            {isAuthenticated ? 'Add to My Pantry' : 'Sign in to add'}
          </Button>
        </div>
      </div>
    </div>
  )
}
