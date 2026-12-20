import { useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShoppingBag,
  XCircle,
} from 'lucide-react'
import { useMealPlans, useShoppingList } from '../hooks/useMealPlans'
import { StatCard } from '../components/ui/StatCard'
import { Button } from '../components/ui/Button'
import { Skeleton } from '../components/ui/Skeleton'
import { EmptyState } from '../components/ui/EmptyState'
import {
  formatQuantity,
  getPantryErrorMessage,
} from '../components/pantry/pantryConstants'

const STATUS_META = {
  unavailable: {
    label: 'Missing / Unavailable',
    badge: 'bg-[var(--status-danger-soft)] text-[var(--status-danger)]',
    Icon: XCircle,
  },
  insufficient: {
    label: 'Insufficient stock',
    badge: 'bg-[var(--status-warning-soft)] text-[var(--status-warning)]',
    Icon: AlertTriangle,
  },
  unconvertible: {
    label: 'Manual review (unit)',
    badge: 'bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)]',
    Icon: AlertCircle,
  },
  ambiguous: {
    label: 'Ambiguous match',
    badge: 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]',
    Icon: AlertCircle,
  },
}

export function ShoppingListPage({ initialPlanId = '', onGoToPlanner }) {
  const plansQuery = useMealPlans({ page: 1, limit: 20 })
  const plans = plansQuery.data?.data || []

  const [selectedPlanId, setSelectedPlanId] = useState(initialPlanId)
  const [includeOptional, setIncludeOptional] = useState(false)

  const activePlan =
    plans.find((p) => p.id === selectedPlanId) || plans[0] || null
  const activePlanId = activePlan?.id || ''

  const listQuery = useShoppingList(
    activePlanId,
    { includeOptional },
    { enabled: Boolean(activePlanId) },
  )

  const payload = listQuery.data?.data || null
  const meta = listQuery.data?.meta || null
  const items = payload?.items || []
  const summary = payload?.summary || {
    totalGroups: 0,
    toBuyCount: 0,
    unavailableCount: 0,
    insufficientCount: 0,
    unconvertibleCount: 0,
    ambiguousCount: 0,
    coveredCount: 0,
  }

  return (
    <div className="space-y-6 animate-fade-in-up">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)]">
            Shopping List
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1.5">
            Dynamically computed from your planned meals and current pantry stock (read-only).
          </p>
        </div>

        <Button
          variant="secondary"
          size="md"
          onClick={() => onGoToPlanner?.()}
        >
          <CalendarDays className="w-4 h-4" aria-hidden="true" />
          Open Meal Planner
        </Button>
      </section>

      {plansQuery.isLoading ? (
        <Skeleton className="h-40 w-full rounded-2xl" />
      ) : plansQuery.isError ? (
        <div className="surface-card rounded-2xl p-8 text-center">
          <p className="text-sm text-[var(--status-danger)]">
            {getPantryErrorMessage(plansQuery.error)}
          </p>
          <Button
            variant="primary"
            size="sm"
            className="mt-4"
            onClick={() => plansQuery.refetch()}
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : plans.length === 0 ? (
        <EmptyState
          icon={ShoppingBag}
          title="No meal plans found"
          description="Create a meal plan and schedule recipes to generate your dynamic shopping list."
          actionLabel="Open Meal Planner"
          onAction={onGoToPlanner}
        />
      ) : (
        <>
          {/* Plan Selector & Options */}
          <section className="surface-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="sl-plan-select" className="text-sm font-medium text-[var(--text-secondary)]">
                Meal plan
              </label>
              <select
                id="sl-plan-select"
                value={activePlanId}
                onChange={(event) => setSelectedPlanId(event.target.value)}
                className="h-10 px-3 rounded-xl bg-[var(--bg-subtle)] border border-transparent text-sm font-semibold text-[var(--text-primary)] focus:outline-none focus:bg-[var(--bg-surface)] focus:border-[var(--brand-primary)]"
              >
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-2 text-sm text-[var(--text-primary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeOptional}
                  onChange={(event) => setIncludeOptional(event.target.checked)}
                  className="h-4 w-4 rounded accent-[var(--brand-primary)]"
                />
                Include optional ingredients
              </label>
              {listQuery.isFetching && !listQuery.isLoading ? (
                <Loader2 className="w-4 h-4 animate-spin text-[var(--text-muted)]" aria-hidden="true" />
              ) : null}
            </div>
          </section>

          {/* Summary Stats */}
          <section
            aria-label="Shopping list summary"
            className="grid grid-cols-2 lg:grid-cols-4 gap-4"
          >
            <StatCard
              label="Items to Buy / Review"
              value={listQuery.isLoading ? '—' : summary.toBuyCount}
              hint={`${summary.totalGroups} total groups`}
              icon={ShoppingBag}
              tone="terracotta"
            />
            <StatCard
              label="Covered by Pantry"
              value={listQuery.isLoading ? '—' : summary.coveredCount}
              hint="Fully stocked"
              icon={CheckCircle2}
              tone="forest"
            />
            <StatCard
              label="Missing / Insufficient"
              value={
                listQuery.isLoading
                  ? '—'
                  : summary.unavailableCount + summary.insufficientCount
              }
              hint={`${summary.unavailableCount} missing · ${summary.insufficientCount} short`}
              icon={AlertTriangle}
              tone="warning"
            />
            <StatCard
              label="Manual Review"
              value={
                listQuery.isLoading
                  ? '—'
                  : summary.unconvertibleCount + summary.ambiguousCount
              }
              hint="Unit or match checks"
              icon={AlertCircle}
              tone="sage"
            />
          </section>

          {/* Unavailable Recipes Notice */}
          {meta?.unavailableRecipes?.length > 0 ? (
            <div
              role="alert"
              className="surface-card rounded-2xl p-4 border-l-4 border-l-[var(--status-warning)] text-xs text-[var(--text-secondary)]"
            >
              <strong className="text-[var(--text-primary)]">
                {meta.unavailableRecipes.length} recipe(s) skipped:
              </strong>{' '}
              unpublished, deleted, or invalid-servings recipes cannot be included in the calculation.
            </div>
          ) : null}

          {/* Items List */}
          {listQuery.isLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, idx) => (
                <Skeleton key={idx} className="h-20 w-full rounded-2xl" />
              ))}
            </div>
          ) : listQuery.isError ? (
            <div className="surface-card rounded-2xl p-8 text-center">
              <p className="text-sm text-[var(--status-danger)]">
                {getPantryErrorMessage(listQuery.error)}
              </p>
              <Button
                variant="primary"
                size="sm"
                className="mt-4"
                onClick={() => listQuery.refetch()}
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                Retry
              </Button>
            </div>
          ) : items.length === 0 ? (
            <EmptyState
              icon={CheckCircle2}
              title={
                meta?.mealsEvaluated === 0
                  ? 'No planned meals to evaluate'
                  : 'Everything is covered!'
              }
              description={
                meta?.mealsEvaluated === 0
                  ? 'Add recipes with status "planned" to this meal plan to calculate needed ingredients.'
                  : 'Your current pantry covers every measurable required ingredient for this meal plan.'
              }
              actionLabel="Open Meal Planner"
              onAction={onGoToPlanner}
            />
          ) : (
            <div className="space-y-3">
              {items.map((item) => {
                const statusInfo =
                  STATUS_META[item.status] || STATUS_META.ambiguous
                const StatusIcon = statusInfo.Icon
                const unitLabel = item.canonicalUnit || ''

                return (
                  <article
                    key={item.key}
                    className="surface-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-bold text-[var(--text-primary)] capitalize">
                          {item.name}
                        </h2>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${statusInfo.badge}`}
                        >
                          <StatusIcon className="w-3 h-3" aria-hidden="true" />
                          {statusInfo.label}
                        </span>
                        {item.expiredStock ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--status-danger-soft)] text-[var(--status-danger)]">
                            Expired pantry stock
                          </span>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
                        {item.requiredQuantity !== null ? (
                          <span>
                            Required:{' '}
                            <strong className="text-[var(--text-primary)]">
                              {formatQuantity(item.requiredQuantity)} {unitLabel}
                            </strong>
                          </span>
                        ) : null}
                        {item.availableQuantity !== null ? (
                          <span>
                            In pantry:{' '}
                            <strong className="text-[var(--text-primary)]">
                              {formatQuantity(item.availableQuantity)} {unitLabel}
                            </strong>
                          </span>
                        ) : null}
                        {item.shortfallQuantity !== null &&
                        item.shortfallQuantity > 0 ? (
                          <span className="text-[var(--accent-terracotta)] font-semibold">
                            Buy: {formatQuantity(item.shortfallQuantity)}{' '}
                            {unitLabel}
                          </span>
                        ) : null}
                      </div>

                      {item.hasUnspecifiedQuantity ? (
                        <p className="text-xs text-[var(--text-muted)]">
                          Includes unspecified quantity (e.g., &ldquo;to taste&rdquo;) — verify manually.
                        </p>
                      ) : null}

                      {item.sources?.length > 0 ? (
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Used in:{' '}
                          {[
                            ...new Set(
                              item.sources.map((s) => s.recipeName).filter(Boolean),
                            ),
                          ].join(', ')}
                        </p>
                      ) : null}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </>
      )}
    </div>
  )
}
