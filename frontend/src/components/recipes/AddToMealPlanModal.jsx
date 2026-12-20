import { useEffect, useState } from 'react'
import { AlertCircle, CalendarDays, Loader2, X } from 'lucide-react'
import { useAddMealToPlan, useMealPlans } from '../../hooks/useMealPlans'
import { Button } from '../ui/Button'
import { getPantryErrorMessage } from '../pantry/pantryConstants'

const MEAL_TYPES = [
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'lunch', label: 'Lunch' },
  { value: 'dinner', label: 'Dinner' },
  { value: 'snack', label: 'Snack' },
]

function toDateInput(iso) {
  if (!iso) return ''
  return String(iso).slice(0, 10)
}

export function AddToMealPlanModal({ recipe, onClose, onAdded, onGoToPlanner }) {
  const plansQuery = useMealPlans({ page: 1, limit: 20 })
  const plans = plansQuery.data?.data || []

  const [selectedPlanId, setSelectedPlanId] = useState('')
  const [date, setDate] = useState('')
  const [mealType, setMealType] = useState('dinner')
  const [servings, setServings] = useState(
    recipe?.servings ? String(recipe.servings) : '2',
  )
  const [notes, setNotes] = useState('')
  const [formError, setFormError] = useState('')

  const activePlan =
    plans.find((plan) => plan.id === selectedPlanId) || plans[0] || null
  const effectivePlanId = activePlan?.id || ''
  const minDate = activePlan ? toDateInput(activePlan.startDate) : ''
  const maxDate = activePlan ? toDateInput(activePlan.endDate) : ''
  const effectiveDate = date || minDate

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const addMutation = useAddMealToPlan({
    onSuccess: () => {
      onAdded?.(activePlan?.name || 'meal plan')
      onClose()
    },
    onError: (error) => {
      setFormError(getPantryErrorMessage(error, 'Could not add recipe to meal plan.'))
    },
  })

  const handleSubmit = (event) => {
    event.preventDefault()
    if (addMutation.isPending) return
    setFormError('')

    if (!effectivePlanId) {
      setFormError('Select a meal plan first.')
      return
    }
    if (!effectiveDate) {
      setFormError('Choose a date within the meal plan range.')
      return
    }

    const parsedServings = Number(servings)
    if (!Number.isInteger(parsedServings) || parsedServings < 1 || parsedServings > 50) {
      setFormError('Servings must be a whole number between 1 and 50.')
      return
    }

    addMutation.mutate({
      planId: effectivePlanId,
      data: {
        date: effectiveDate,
        mealType,
        recipeId: recipe.id,
        servings: parsedServings,
        notes: notes.trim() === '' ? null : notes.trim(),
      },
    })
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-meal-plan-title"
    >
      <div
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={() => {
          if (!addMutation.isPending) onClose()
        }}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-md surface-card rounded-2xl p-5 sm:p-6 space-y-5 animate-fade-in-up">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
              <CalendarDays className="w-5 h-5" aria-hidden="true" />
            </span>
            <div>
              <h2
                id="add-meal-plan-title"
                className="text-base font-bold text-[var(--text-primary)]"
              >
                Add to meal plan
              </h2>
              <p className="text-xs text-[var(--text-secondary)] truncate max-w-[260px]">
                {recipe.name}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={addMutation.isPending}
            aria-label="Close dialog"
            className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {plansQuery.isLoading ? (
          <div className="py-6 flex items-center justify-center gap-2 text-sm text-[var(--text-muted)]">
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            Loading your meal plans…
          </div>
        ) : plans.length === 0 ? (
          <div className="space-y-4 text-center py-3">
            <p className="text-sm text-[var(--text-secondary)]">
              You don&rsquo;t have any meal plans yet. Create a plan in Meal Planner to schedule this recipe.
            </p>
            <div className="flex justify-center gap-2">
              <Button variant="secondary" size="sm" onClick={onClose}>
                Close
              </Button>
              {onGoToPlanner ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    onClose()
                    onGoToPlanner()
                  }}
                >
                  Open Meal Planner
                </Button>
              ) : null}
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {formError ? (
              <div
                role="alert"
                className="flex items-start gap-2 p-3 rounded-xl bg-[var(--status-danger-soft)] text-xs font-medium text-[var(--status-danger)]"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{formError}</span>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <label htmlFor="mp-select" className="block text-sm font-medium text-[var(--text-primary)]">
                Meal plan
              </label>
              <select
                id="mp-select"
                value={effectivePlanId}
                onChange={(event) => {
                  setSelectedPlanId(event.target.value)
                  setDate('')
                }}
                disabled={addMutation.isPending}
                className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
              >
                {plans.map((plan) => (
                  <option key={plan.id} value={plan.id}>
                    {plan.name} ({toDateInput(plan.startDate)} – {toDateInput(plan.endDate)})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="mp-date" className="block text-sm font-medium text-[var(--text-primary)]">
                  Date
                </label>
                <input
                  id="mp-date"
                  type="date"
                  value={effectiveDate}
                  min={minDate}
                  max={maxDate}
                  onChange={(event) => setDate(event.target.value)}
                  disabled={addMutation.isPending}
                  className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="mp-type" className="block text-sm font-medium text-[var(--text-primary)]">
                  Meal slot
                </label>
                <select
                  id="mp-type"
                  value={mealType}
                  onChange={(event) => setMealType(event.target.value)}
                  disabled={addMutation.isPending}
                  className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                >
                  {MEAL_TYPES.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="mp-servings" className="block text-sm font-medium text-[var(--text-primary)]">
                Servings
              </label>
              <input
                id="mp-servings"
                type="number"
                min={1}
                max={50}
                step={1}
                value={servings}
                onChange={(event) => setServings(event.target.value)}
                disabled={addMutation.isPending}
                className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="mp-notes" className="block text-sm font-medium text-[var(--text-primary)]">
                Notes <span className="text-[var(--text-muted)] font-normal">(optional)</span>
              </label>
              <input
                id="mp-notes"
                type="text"
                maxLength={200}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Any prep notes…"
                disabled={addMutation.isPending}
                className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <Button
                variant="secondary"
                size="md"
                onClick={onClose}
                disabled={addMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={addMutation.isPending}
              >
                {addMutation.isPending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Scheduling…</span>
                  </>
                ) : (
                  'Add meal'
                )}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
