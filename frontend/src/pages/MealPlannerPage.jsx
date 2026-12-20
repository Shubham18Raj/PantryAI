import { useState } from 'react'
import {
  AlertCircle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Pencil,
  Plus,
  RefreshCw,
  ShoppingBag,
  Trash2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import {
  useAddMealToPlan,
  useCreateMealPlan,
  useDeleteMealFromPlan,
  useDeleteMealPlan,
  useMealPlanDetail,
  useMealPlans,
  useUpdateMealInPlan,
  useUpdateMealPlan,
} from '../hooks/useMealPlans'
import { Button } from '../components/ui/Button'
import { Skeleton } from '../components/ui/Skeleton'
import { EmptyState } from '../components/ui/EmptyState'
import { MealPlanFormModal } from '../components/mealPlans/MealPlanFormModal'
import { ScheduleMealModal } from '../components/mealPlans/ScheduleMealModal'
import { getPantryErrorMessage } from '../components/pantry/pantryConstants'

const MEAL_SLOTS = [
  { key: 'breakfast', label: 'Breakfast' },
  { key: 'lunch', label: 'Lunch' },
  { key: 'dinner', label: 'Dinner' },
  { key: 'snack', label: 'Snack' },
]

const STATUS_BADGE = {
  planned: 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]',
  cooked: 'bg-[var(--status-success-soft)] text-[var(--status-success)]',
  skipped: 'bg-[var(--bg-subtle)] text-[var(--text-muted)] line-through',
}

function enumerateDates(startIso, endIso) {
  if (!startIso || !endIso) return []
  const result = []
  const start = new Date(`${String(startIso).slice(0, 10)}T00:00:00.000Z`)
  const end = new Date(`${String(endIso).slice(0, 10)}T00:00:00.000Z`)
  const cursor = new Date(start.getTime())
  while (cursor.getTime() <= end.getTime()) {
    result.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return result
}

function formatDayHeader(isoDate) {
  const dt = new Date(`${isoDate}T00:00:00.000Z`)
  return {
    weekday: new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      timeZone: 'UTC',
    }).format(dt),
    dayLabel: new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(dt),
  }
}

function formatRange(startIso, endIso) {
  if (!startIso || !endIso) return ''
  const fmt = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
  return `${fmt.format(new Date(startIso))} – ${fmt.format(new Date(endIso))}`
}

export function MealPlannerPage({ onOpenShoppingList, onSelectRecipe }) {
  const plansQuery = useMealPlans({ page: 1, limit: 20 })
  const plans = plansQuery.data?.data || []

  const [selectedPlanId, setSelectedPlanId] = useState('')
  const [weekOffset, setWeekOffset] = useState(0)
  const [planModal, setPlanModal] = useState(null) // { mode: 'create'|'edit', plan? }
  const [planModalError, setPlanModalError] = useState(null)
  const [mealModal, setMealModal] = useState(null) // { mode: 'add'|'edit', meal?, date?, mealType? }
  const [mealModalError, setMealModalError] = useState(null)

  const activePlanSummary =
    plans.find((p) => p.id === selectedPlanId) || plans[0] || null
  const activePlanId = activePlanSummary?.id || ''

  const detailQuery = useMealPlanDetail(activePlanId, {
    enabled: Boolean(activePlanId),
  })
  const planDetail = detailQuery.data?.data || null

  const createPlanMutation = useCreateMealPlan({
    onSuccess: (res) => {
      toast.success(`Created "${res?.data?.name || 'meal plan'}"`)
      if (res?.data?.id) setSelectedPlanId(res.data.id)
      setWeekOffset(0)
      setPlanModal(null)
      setPlanModalError(null)
    },
    onError: (err) => setPlanModalError(err),
  })

  const updatePlanMutation = useUpdateMealPlan({
    onSuccess: () => {
      toast.success('Updated meal plan')
      setWeekOffset(0)
      setPlanModal(null)
      setPlanModalError(null)
    },
    onError: (err) => setPlanModalError(err),
  })

  const deletePlanMutation = useDeleteMealPlan({
    onSuccess: () => {
      toast.success('Deleted meal plan')
      setSelectedPlanId('')
      setWeekOffset(0)
    },
    onError: (err) => toast.error(getPantryErrorMessage(err)),
  })

  const addMealMutation = useAddMealToPlan({
    onSuccess: () => {
      toast.success('Recipe added to meal plan')
      setMealModal(null)
      setMealModalError(null)
    },
    onError: (err) => setMealModalError(err),
  })

  const updateMealMutation = useUpdateMealInPlan({
    onSuccess: () => {
      toast.success('Updated scheduled meal')
      setMealModal(null)
      setMealModalError(null)
    },
    onError: (err) => setMealModalError(err),
  })

  const deleteMealMutation = useDeleteMealFromPlan({
    onSuccess: () => toast.success('Removed meal from plan'),
    onError: (err) => toast.error(getPantryErrorMessage(err)),
  })

  const allDates = planDetail
    ? enumerateDates(planDetail.startDate, planDetail.endDate)
    : []
  const totalWeeks = Math.max(1, Math.ceil(allDates.length / 7))
  const safeWeekOffset = Math.min(weekOffset, totalWeeks - 1)
  const visibleDates = allDates.slice(
    safeWeekOffset * 7,
    safeWeekOffset * 7 + 7,
  )

  const meals = planDetail?.meals || []
  const mealsByCell = new Map()
  for (const meal of meals) {
    const key = `${String(meal.date).slice(0, 10)}|${meal.mealType}`
    const list = mealsByCell.get(key) || []
    list.push(meal)
    mealsByCell.set(key, list)
  }

  const todayIso = new Date().toISOString().slice(0, 10)

  const handlePlanSubmit = (payload) => {
    setPlanModalError(null)
    if (planModal?.mode === 'edit' && planModal.plan?.id) {
      updatePlanMutation.mutate({ id: planModal.plan.id, data: payload })
    } else {
      createPlanMutation.mutate(payload)
    }
  }

  const handleMealSubmit = (payload) => {
    setMealModalError(null)
    if (mealModal?.mode === 'edit' && mealModal.meal?.id) {
      updateMealMutation.mutate({
        planId: activePlanId,
        mealId: mealModal.meal.id,
        data: payload,
      })
    } else {
      addMealMutation.mutate({ planId: activePlanId, data: payload })
    }
  }

  return (
    <div className="space-y-6 animate-fade-in-up">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)]">
            Meal Planner
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1.5">
            Schedule recipes across your week and generate dynamic shopping lists directly from your pantry.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {activePlanId ? (
            <Button
              variant="soft"
              size="md"
              onClick={() => onOpenShoppingList?.(activePlanId)}
            >
              <ShoppingBag className="w-4 h-4" aria-hidden="true" />
              Shopping List
            </Button>
          ) : null}
          <Button
            variant="primary"
            size="md"
            onClick={() => {
              setPlanModalError(null)
              setPlanModal({ mode: 'create', plan: null })
            }}
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            New Meal Plan
          </Button>
        </div>
      </section>

      {plansQuery.isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-14 w-full rounded-2xl" />
          <Skeleton className="h-96 w-full rounded-2xl" />
        </div>
      ) : plansQuery.isError ? (
        <div className="surface-card rounded-2xl p-8 text-center flex flex-col items-center">
          <AlertCircle className="w-8 h-8 text-[var(--status-danger)] mb-3" aria-hidden="true" />
          <p className="text-sm font-semibold text-[var(--text-primary)]">
            Could not load meal plans
          </p>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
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
          icon={CalendarDays}
          title="No meal plans yet"
          description="Create your first meal plan to organize breakfasts, lunches, dinners, and snacks."
          actionLabel="Create Meal Plan"
          onAction={() => {
            setPlanModalError(null)
            setPlanModal({ mode: 'create', plan: null })
          }}
        />
      ) : (
        <>
          {/* Plan Selector & Actions Bar */}
          <section className="surface-card rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <label htmlFor="active-plan-select" className="sr-only">
                Select meal plan
              </label>
              <select
                id="active-plan-select"
                value={activePlanId}
                onChange={(event) => {
                  setSelectedPlanId(event.target.value)
                  setWeekOffset(0)
                }}
                className="h-10 px-3 rounded-xl bg-[var(--bg-subtle)] border border-transparent text-sm font-semibold text-[var(--text-primary)] focus:outline-none focus:bg-[var(--bg-surface)] focus:border-[var(--brand-primary)]"
              >
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({formatRange(p.startDate, p.endDate)})
                  </option>
                ))}
              </select>

              <span className="text-xs text-[var(--text-muted)] px-2">
                {meals.length} scheduled meal{meals.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setMealModalError(null)
                  setMealModal({
                    mode: 'add',
                    date: visibleDates[0] || String(activePlanSummary.startDate).slice(0, 10),
                    mealType: 'dinner',
                  })
                }}
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Add meal
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setPlanModalError(null)
                  setPlanModal({ mode: 'edit', plan: activePlanSummary })
                }}
              >
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                Edit plan
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={deletePlanMutation.isPending}
                onClick={() => {
                  if (
                    window.confirm(
                      `Delete meal plan "${activePlanSummary.name}" and all its scheduled meals?`,
                    )
                  ) {
                    deletePlanMutation.mutate(activePlanId)
                  }
                }}
              >
                <Trash2 className="w-3.5 h-3.5 text-[var(--status-danger)]" aria-hidden="true" />
                <span className="text-[var(--status-danger)]">Delete</span>
              </Button>
            </div>
          </section>

          {/* Week Switcher */}
          {totalWeeks > 1 ? (
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-medium text-[var(--text-secondary)]">
                Showing week {safeWeekOffset + 1} of {totalWeeks} (
                {visibleDates[0]} to {visibleDates[visibleDates.length - 1]})
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={safeWeekOffset <= 0}
                  onClick={() => setWeekOffset((prev) => Math.max(0, prev - 1))}
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  Prev week
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={safeWeekOffset >= totalWeeks - 1}
                  onClick={() =>
                    setWeekOffset((prev) => Math.min(totalWeeks - 1, prev + 1))
                  }
                >
                  Next week
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          ) : null}

          {/* Weekly Calendar Grid */}
          {detailQuery.isLoading ? (
            <Skeleton className="h-96 w-full rounded-2xl" />
          ) : detailQuery.isError ? (
            <div className="surface-card rounded-2xl p-6 text-center">
              <p className="text-sm text-[var(--status-danger)]">
                {getPantryErrorMessage(detailQuery.error)}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-7 gap-3">
              {visibleDates.map((isoDate) => {
                const { weekday, dayLabel } = formatDayHeader(isoDate)
                const isToday = isoDate === todayIso

                return (
                  <div
                    key={isoDate}
                    className={`surface-card rounded-2xl p-3 flex flex-col gap-3 min-w-0 ${
                      isToday ? 'ring-2 ring-[var(--brand-primary)]/40' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
                      <div>
                        <p
                          className={`text-xs font-bold uppercase tracking-wider ${
                            isToday
                              ? 'text-[var(--brand-primary)]'
                              : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          {weekday}
                          {isToday ? ' · Today' : ''}
                        </p>
                        <p className="text-sm font-bold text-[var(--text-primary)]">
                          {dayLabel}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2.5 flex-1">
                      {MEAL_SLOTS.map((slot) => {
                        const cellMeals =
                          mealsByCell.get(`${isoDate}|${slot.key}`) || []

                        return (
                          <div key={slot.key} className="space-y-1.5">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                                {slot.label}
                              </span>
                              <button
                                type="button"
                                aria-label={`Add ${slot.label} on ${dayLabel}`}
                                onClick={() => {
                                  setMealModalError(null)
                                  setMealModal({
                                    mode: 'add',
                                    date: isoDate,
                                    mealType: slot.key,
                                  })
                                }}
                                className="h-5 w-5 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--brand-primary)] hover:bg-[var(--brand-primary-soft)] cursor-pointer transition-colors"
                              >
                                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>

                            {cellMeals.map((meal) => (
                              <div
                                key={meal.id}
                                className="p-2.5 rounded-xl bg-[var(--bg-subtle)]/80 border border-[var(--border-subtle)] space-y-1.5"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (meal.recipe?.id && onSelectRecipe) {
                                      onSelectRecipe(meal.recipe.id)
                                    }
                                  }}
                                  className="text-xs font-semibold text-[var(--text-primary)] text-left leading-snug line-clamp-2 hover:text-[var(--brand-primary)] cursor-pointer block w-full"
                                >
                                  {meal.recipe
                                    ? meal.recipe.name
                                    : 'Recipe unavailable'}
                                </button>
                                <div className="flex items-center justify-between gap-1">
                                  <span
                                    className={`text-[10px] font-semibold capitalize px-1.5 py-0.5 rounded-full ${
                                      STATUS_BADGE[meal.status] ||
                                      STATUS_BADGE.planned
                                    }`}
                                  >
                                    {meal.status}
                                  </span>
                                  <span className="text-[10px] text-[var(--text-muted)]">
                                    {meal.servings} srv
                                  </span>
                                </div>
                                {meal.notes ? (
                                  <p className="text-[10px] text-[var(--text-secondary)] line-clamp-2">
                                    {meal.notes}
                                  </p>
                                ) : null}
                                <div className="flex items-center justify-end gap-1 pt-1 border-t border-[var(--border-subtle)]/80">
                                  <button
                                    type="button"
                                    aria-label="Edit scheduled meal"
                                    onClick={() => {
                                      setMealModalError(null)
                                      setMealModal({ mode: 'edit', meal })
                                    }}
                                    className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label="Remove scheduled meal"
                                    disabled={deleteMealMutation.isPending}
                                    onClick={() =>
                                      deleteMealMutation.mutate({
                                        planId: activePlanId,
                                        mealId: meal.id,
                                      })
                                    }
                                    className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      {planModal ? (
        <MealPlanFormModal
          mode={planModal.mode}
          plan={planModal.plan}
          isSaving={createPlanMutation.isPending || updatePlanMutation.isPending}
          apiError={planModalError}
          onClose={() => {
            setPlanModal(null)
            setPlanModalError(null)
          }}
          onSubmit={handlePlanSubmit}
        />
      ) : null}

      {mealModal && planDetail ? (
        <ScheduleMealModal
          mode={mealModal.mode}
          plan={planDetail}
          meal={mealModal.meal}
          defaultDate={mealModal.date}
          defaultMealType={mealModal.mealType}
          isSaving={addMealMutation.isPending || updateMealMutation.isPending}
          apiError={mealModalError}
          onClose={() => {
            setMealModal(null)
            setMealModalError(null)
          }}
          onSubmit={handleMealSubmit}
        />
      ) : null}
    </div>
  )
}
