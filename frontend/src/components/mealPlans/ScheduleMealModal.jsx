import { useEffect, useState } from 'react'
import { AlertCircle, Check, Loader2, Search, X } from 'lucide-react'
import { useRecipes, useRecipeSearch } from '../../hooks/useRecipes'
import { Button } from '../ui/Button'
import { getPantryErrorMessage } from '../pantry/pantryConstants'

const MEAL_TYPES = [
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'lunch', label: 'Lunch' },
  { value: 'dinner', label: 'Dinner' },
  { value: 'snack', label: 'Snack' },
]

const MEAL_STATUSES = [
  { value: 'planned', label: 'Planned' },
  { value: 'cooked', label: 'Cooked' },
  { value: 'skipped', label: 'Skipped' },
]

function useDebouncedValue(value, delayMs = 250) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs)
    return () => window.clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

function toDateInput(iso) {
  return iso ? String(iso).slice(0, 10) : ''
}

export function ScheduleMealModal({
  mode = 'add',
  plan,
  meal = null,
  defaultDate = '',
  defaultMealType = 'dinner',
  isSaving = false,
  apiError = null,
  onClose,
  onSubmit,
}) {
  const isEdit = mode === 'edit' && Boolean(meal)
  const minDate = toDateInput(plan?.startDate)
  const maxDate = toDateInput(plan?.endDate)

  const [recipeSearch, setRecipeSearch] = useState('')
  const [selectedRecipe, setSelectedRecipe] = useState(
    isEdit ? meal.recipe || null : null,
  )
  const [date, setDate] = useState(
    isEdit ? toDateInput(meal.date) : defaultDate || minDate,
  )
  const [mealType, setMealType] = useState(
    isEdit ? meal.mealType : defaultMealType,
  )
  const [servings, setServings] = useState(
    isEdit ? String(meal.servings) : '2',
  )
  const [status, setStatus] = useState(isEdit ? meal.status : 'planned')
  const [notes, setNotes] = useState(isEdit && meal.notes ? meal.notes : '')
  const [error, setError] = useState('')

  const debouncedSearch = useDebouncedValue(recipeSearch.trim(), 250)
  const hasSearch = debouncedSearch.length > 0

  const listQuery = useRecipes(
    { page: 1, limit: 12, sort: 'name' },
    { enabled: !isEdit && !hasSearch },
  )
  const searchQuery = useRecipeSearch(
    debouncedSearch,
    { page: 1, limit: 12 },
    { enabled: !isEdit && hasSearch },
  )

  const recipeOptions = hasSearch
    ? searchQuery.data?.data || []
    : listQuery.data?.data || []
  const isLoadingOptions = hasSearch
    ? searchQuery.isLoading || searchQuery.isFetching
    : listQuery.isLoading

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !isSaving) onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isSaving, onClose])

  const handleSubmit = (event) => {
    event.preventDefault()
    if (isSaving) return
    setError('')

    if (!isEdit && !selectedRecipe?.id) {
      setError('Please select a recipe.')
      return
    }
    if (!date) {
      setError('Please select a date.')
      return
    }

    const parsedServings = Number(servings)
    if (!Number.isInteger(parsedServings) || parsedServings < 1 || parsedServings > 50) {
      setError('Servings must be a whole number between 1 and 50.')
      return
    }

    const normalizedNotes = notes.trim() === '' ? null : notes.trim()

    if (isEdit) {
      onSubmit({
        date,
        mealType,
        servings: parsedServings,
        status,
        notes: normalizedNotes,
      })
    } else {
      onSubmit({
        date,
        mealType,
        recipeId: selectedRecipe.id,
        servings: parsedServings,
        notes: normalizedNotes,
      })
    }
  }

  const displayError = error || (apiError ? getPantryErrorMessage(apiError) : '')

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="schedule-meal-title"
    >
      <div
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={() => {
          if (!isSaving) onClose()
        }}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-lg max-h-[90vh] overflow-y-auto surface-card rounded-2xl p-5 sm:p-6 space-y-5 animate-fade-in-up">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="schedule-meal-title"
              className="text-lg font-bold text-[var(--text-primary)]"
            >
              {isEdit ? 'Edit scheduled meal' : 'Schedule a recipe'}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {plan?.name} ({minDate} – {maxDate})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Close dialog"
            className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {displayError ? (
          <div
            role="alert"
            className="flex items-start gap-2 p-3 rounded-xl bg-[var(--status-danger-soft)] text-xs font-medium text-[var(--status-danger)]"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{displayError}</span>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {isEdit ? (
            <div className="p-3 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
              <p className="text-xs text-[var(--text-muted)]">Recipe</p>
              <p className="text-sm font-bold text-[var(--text-primary)]">
                {meal.recipe ? meal.recipe.name : 'Recipe unavailable'}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <label
                htmlFor="sched-recipe-search"
                className="block text-sm font-medium text-[var(--text-primary)]"
              >
                Recipe
              </label>

              {selectedRecipe ? (
                <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-[var(--brand-primary-soft)] border border-[var(--brand-primary)]/25">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-6 h-6 rounded-full bg-[var(--brand-primary)] text-[var(--brand-primary-fg)] flex items-center justify-center shrink-0">
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    </span>
                    <span className="text-sm font-semibold text-[var(--text-primary)] truncate">
                      {selectedRecipe.name}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedRecipe(null)}
                    className="text-xs font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer shrink-0"
                  >
                    Change
                  </button>
                </div>
              ) : (
                <>
                  <div className="relative flex items-center">
                    <Search
                      className="w-4 h-4 text-[var(--text-muted)] absolute left-3 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="sched-recipe-search"
                      type="search"
                      value={recipeSearch}
                      onChange={(event) => setRecipeSearch(event.target.value)}
                      placeholder="Search published recipes…"
                      className="w-full h-10 pl-9 pr-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                    />
                  </div>
                  <div className="max-h-40 overflow-y-auto rounded-xl border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
                    {isLoadingOptions ? (
                      <div className="p-4 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        Loading recipes…
                      </div>
                    ) : recipeOptions.length > 0 ? (
                      recipeOptions.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => {
                            setSelectedRecipe(option)
                            if (option.servings) {
                              setServings(String(option.servings))
                            }
                          }}
                          className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                        >
                          <p className="text-sm font-medium text-[var(--text-primary)] truncate">
                            {option.name}
                          </p>
                          <p className="text-xs text-[var(--text-muted)] capitalize">
                            {option.cuisine} · {option.difficulty} · {option.cookingTime} min
                          </p>
                        </button>
                      ))
                    ) : (
                      <p className="p-4 text-xs text-center text-[var(--text-muted)]">
                        No recipes found.
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="sched-date" className="block text-sm font-medium text-[var(--text-primary)]">
                Date
              </label>
              <input
                id="sched-date"
                type="date"
                value={date}
                min={minDate}
                max={maxDate}
                onChange={(event) => setDate(event.target.value)}
                disabled={isSaving}
                className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sched-type" className="block text-sm font-medium text-[var(--text-primary)]">
                Meal slot
              </label>
              <select
                id="sched-type"
                value={mealType}
                onChange={(event) => setMealType(event.target.value)}
                disabled={isSaving}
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

          <div className={`grid grid-cols-1 ${isEdit ? 'sm:grid-cols-2' : ''} gap-3`}>
            <div className="space-y-1.5">
              <label htmlFor="sched-servings" className="block text-sm font-medium text-[var(--text-primary)]">
                Servings
              </label>
              <input
                id="sched-servings"
                type="number"
                min={1}
                max={50}
                step={1}
                value={servings}
                onChange={(event) => setServings(event.target.value)}
                disabled={isSaving}
                className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
              />
            </div>

            {isEdit ? (
              <div className="space-y-1.5">
                <label htmlFor="sched-status" className="block text-sm font-medium text-[var(--text-primary)]">
                  Status
                </label>
                <select
                  id="sched-status"
                  value={status}
                  onChange={(event) => setStatus(event.target.value)}
                  disabled={isSaving}
                  className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                >
                  {MEAL_STATUSES.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="sched-notes" className="block text-sm font-medium text-[var(--text-primary)]">
              Notes <span className="text-[var(--text-muted)] font-normal">(optional)</span>
            </label>
            <input
              id="sched-notes"
              type="text"
              maxLength={200}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Prep reminders or substitutions…"
              disabled={isSaving}
              className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <Button variant="secondary" size="md" onClick={onClose} disabled={isSaving}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="md" disabled={isSaving}>
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Saving…</span>
                </>
              ) : isEdit ? (
                'Save changes'
              ) : (
                'Add to plan'
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
