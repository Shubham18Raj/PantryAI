import { useEffect, useState } from 'react'
import { AlertCircle, Loader2, X } from 'lucide-react'
import { Button } from '../ui/Button'
import { getPantryErrorMessage } from '../pantry/pantryConstants'

function getTodayIso() {
  return new Date().toISOString().slice(0, 10)
}

function addDaysIso(iso, days) {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}

function getInclusiveDays(startIso, endIso) {
  if (!startIso || !endIso) return 0
  const s = new Date(`${startIso}T00:00:00.000Z`).getTime()
  const e = new Date(`${endIso}T00:00:00.000Z`).getTime()
  return Math.round((e - s) / (24 * 60 * 60 * 1000)) + 1
}

export function MealPlanFormModal({
  mode = 'create',
  plan = null,
  isSaving = false,
  apiError = null,
  onClose,
  onSubmit,
}) {
  const isEdit = mode === 'edit' && Boolean(plan)
  const today = getTodayIso()

  const [name, setName] = useState(isEdit ? plan.name : '')
  const [startDate, setStartDate] = useState(
    isEdit ? String(plan.startDate).slice(0, 10) : today,
  )
  const [endDate, setEndDate] = useState(
    isEdit ? String(plan.endDate).slice(0, 10) : addDaysIso(today, 6),
  )
  const [error, setError] = useState('')

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !isSaving) onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isSaving, onClose])

  const spanDays = getInclusiveDays(startDate, endDate)

  const handleSubmit = (event) => {
    event.preventDefault()
    if (isSaving) return
    setError('')

    const trimmedName = name.trim()
    if (!trimmedName) {
      setError('Plan name is required.')
      return
    }
    if (trimmedName.length > 100) {
      setError('Plan name cannot exceed 100 characters.')
      return
    }
    if (!startDate || !endDate) {
      setError('Both start date and end date are required.')
      return
    }
    if (spanDays < 1) {
      setError('End date must be on or after the start date.')
      return
    }
    if (spanDays > 31) {
      setError('Meal plan duration cannot exceed 31 inclusive days.')
      return
    }

    onSubmit({ name: trimmedName, startDate, endDate })
  }

  const displayError = error || (apiError ? getPantryErrorMessage(apiError) : '')

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="plan-form-title"
    >
      <div
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={() => {
          if (!isSaving) onClose()
        }}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-md surface-card rounded-2xl p-5 sm:p-6 space-y-5 animate-fade-in-up">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="plan-form-title" className="text-lg font-bold text-[var(--text-primary)]">
              {isEdit ? 'Edit meal plan' : 'Create meal plan'}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Plan between 1 and 31 inclusive calendar days.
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
          <div className="space-y-1.5">
            <label htmlFor="plan-name" className="block text-sm font-medium text-[var(--text-primary)]">
              Plan name
            </label>
            <input
              id="plan-name"
              type="text"
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g., Week of Dec 21"
              disabled={isSaving}
              className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="plan-start" className="block text-sm font-medium text-[var(--text-primary)]">
                Start date
              </label>
              <input
                id="plan-start"
                type="date"
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
                disabled={isSaving}
                className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="plan-end" className="block text-sm font-medium text-[var(--text-primary)]">
                End date
              </label>
              <input
                id="plan-end"
                type="date"
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
                disabled={isSaving}
                className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
              />
            </div>
          </div>

          {spanDays >= 1 ? (
            <p className="text-xs text-[var(--text-muted)]">
              Duration:{' '}
              <span
                className={
                  spanDays > 31
                    ? 'font-semibold text-[var(--status-danger)]'
                    : 'font-semibold text-[var(--text-primary)]'
                }
              >
                {spanDays} day{spanDays === 1 ? '' : 's'}
              </span>{' '}
              (max 31)
            </p>
          ) : null}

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
                'Create plan'
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
