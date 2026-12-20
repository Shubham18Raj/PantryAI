import { useEffect, useState } from 'react'
import { AlertCircle, Check, Loader2, Search, X } from 'lucide-react'
import {
  useIngredientDetail,
  useIngredients,
  useIngredientSearch,
} from '../../hooks/useIngredients'
import { Button } from '../ui/Button'
import {
  formatCategoryLabel,
  getPantryErrorMessage,
  toDateInputValue,
} from './pantryConstants'

const MAX_QUANTITY = 1_000_000

function useDebouncedValue(value, delayMs = 250) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs)
    return () => window.clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

export function PantryItemModal({
  mode = 'add',
  item = null,
  initialIngredient = null,
  isSaving = false,
  apiError = null,
  onClose,
  onSubmit,
}) {
  const isEdit = mode === 'edit' && Boolean(item)

  const [ingredientSearch, setIngredientSearch] = useState('')
  const [selectedIngredientId, setSelectedIngredientId] = useState(
    isEdit ? item.ingredient?.id || '' : initialIngredient?.id || '',
  )
  const [selectedIngredientPreview, setSelectedIngredientPreview] = useState(
    isEdit ? item.ingredient || null : initialIngredient || null,
  )
  const [quantity, setQuantity] = useState(isEdit ? String(item.quantity) : '')
  const [unit, setUnit] = useState(isEdit ? item.unit : '')
  const [expiryDate, setExpiryDate] = useState(
    isEdit ? toDateInputValue(item.expiryDate) : '',
  )
  const [lowStockThreshold, setLowStockThreshold] = useState(
    isEdit &&
      item.lowStockThreshold !== null &&
      item.lowStockThreshold !== undefined
      ? String(item.lowStockThreshold)
      : '',
  )
  const [notes, setNotes] = useState(isEdit && item.notes ? item.notes : '')
  const [errors, setErrors] = useState({})

  const debouncedSearch = useDebouncedValue(ingredientSearch, 250)
  const hasSearch = debouncedSearch.trim().length > 0

  const catalogQuery = useIngredients(
    { page: 1, limit: 12, sort: 'name' },
    { enabled: !isEdit && !hasSearch },
  )
  const searchQuery = useIngredientSearch(
    debouncedSearch,
    { page: 1, limit: 12 },
    { enabled: !isEdit && hasSearch },
  )

  const ingredientDetailQuery = useIngredientDetail(selectedIngredientId, {
    enabled: Boolean(selectedIngredientId),
  })

  const ingredientOptions = hasSearch
    ? searchQuery.data?.data || []
    : catalogQuery.data?.data || []
  const isOptionsLoading = hasSearch
    ? searchQuery.isLoading || searchQuery.isFetching
    : catalogQuery.isLoading

  const supportedUnits = ingredientDetailQuery.data?.data?.supportedUnits || []
  const detailDefaultUnit = ingredientDetailQuery.data?.data?.defaultUnit || ''
  const effectiveUnit =
    unit || (!isEdit && detailDefaultUnit ? detailDefaultUnit : '')

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !isSaving) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isSaving, onClose])

  const unitChanged = isEdit && effectiveUnit && effectiveUnit !== item.unit

  const handleSelectIngredient = (ingredient) => {
    setSelectedIngredientId(ingredient.id)
    setSelectedIngredientPreview(ingredient)
    setUnit('')
    setErrors((prev) => ({ ...prev, ingredientId: '', unit: '' }))
  }

  const handleSubmit = (event) => {
    event.preventDefault()
    if (isSaving) return

    const nextErrors = {}

    if (!isEdit && !selectedIngredientId) {
      nextErrors.ingredientId = 'Please select an ingredient from the catalog.'
    }

    const parsedQty = Number(quantity)
    if (quantity.trim() === '' || !Number.isFinite(parsedQty)) {
      nextErrors.quantity = 'Enter a valid numeric quantity.'
    } else if (parsedQty <= 0) {
      nextErrors.quantity = 'Quantity must be greater than 0.'
    } else if (parsedQty > MAX_QUANTITY) {
      nextErrors.quantity = 'Quantity cannot exceed 1,000,000.'
    }

    if (!effectiveUnit) {
      nextErrors.unit = 'Please select a supported unit.'
    } else if (
      supportedUnits.length > 0 &&
      !supportedUnits.includes(effectiveUnit)
    ) {
      nextErrors.unit = 'Select one of the supported units for this ingredient.'
    }

    let parsedThreshold = null
    if (lowStockThreshold.trim() !== '') {
      const value = Number(lowStockThreshold)
      if (!Number.isFinite(value) || value < 0) {
        nextErrors.lowStockThreshold =
          'Low-stock threshold must be 0 or greater.'
      } else {
        parsedThreshold = value
      }
    }

    const trimmedNotes = notes.trim()
    if (trimmedNotes.length > 200) {
      nextErrors.notes = 'Notes cannot exceed 200 characters.'
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    const normalizedExpiry = expiryDate.trim() === '' ? null : expiryDate.trim()
    const normalizedNotes = trimmedNotes === '' ? null : trimmedNotes

    if (isEdit) {
      const patch = {
        quantity: parsedQty,
        unit: effectiveUnit,
        expiryDate: normalizedExpiry,
        notes: normalizedNotes,
        // Always include lowStockThreshold when unit changes (even when null)
        // or whenever explicitly updated.
        lowStockThreshold: parsedThreshold,
      }
      onSubmit(patch)
    } else {
      onSubmit({
        ingredientId: selectedIngredientId,
        quantity: parsedQty,
        unit: effectiveUnit,
        expiryDate: normalizedExpiry,
        lowStockThreshold: parsedThreshold,
        notes: normalizedNotes,
      })
    }
  }

  const formattedApiError = apiError ? getPantryErrorMessage(apiError) : ''

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pantry-modal-title"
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
              id="pantry-modal-title"
              className="text-lg font-bold tracking-tight text-[var(--text-primary)]"
            >
              {isEdit ? 'Edit pantry item' : 'Add ingredient to pantry'}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {isEdit
                ? 'Update quantity, unit, expiry date, or low-stock alert.'
                : 'Choose an ingredient from the PantryAI catalog and enter your stock.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Close dialog"
            className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {formattedApiError ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[var(--status-danger-soft)] text-sm text-[var(--status-danger)]"
          >
            <AlertCircle className="w-4.5 h-4.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{formattedApiError}</span>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {/* Ingredient selection (Add) or locked display (Edit) */}
          {isEdit ? (
            <div className="p-3.5 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--brand-sage)]">
                {formatCategoryLabel(item.ingredient?.category)}
              </p>
              <p className="text-sm font-bold text-[var(--text-primary)] mt-0.5">
                {item.ingredient?.name}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <label
                htmlFor="pantry-ingredient-search"
                className="block text-sm font-medium text-[var(--text-primary)]"
              >
                Ingredient
              </label>

              {selectedIngredientPreview ? (
                <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-[var(--brand-primary-soft)] border border-[var(--brand-primary)]/25">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-6 h-6 rounded-full bg-[var(--brand-primary)] text-[var(--brand-primary-fg)] flex items-center justify-center shrink-0">
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                        {selectedIngredientPreview.name}
                      </p>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {formatCategoryLabel(selectedIngredientPreview.category)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedIngredientId('')
                      setSelectedIngredientPreview(null)
                      setUnit('')
                    }}
                    disabled={isSaving}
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
                      id="pantry-ingredient-search"
                      type="search"
                      value={ingredientSearch}
                      onChange={(event) => setIngredientSearch(event.target.value)}
                      placeholder="Search ingredients (e.g., potato, spinach, milk)…"
                      className="w-full h-10 pl-9 pr-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--brand-primary)] focus:ring-3 focus:ring-[var(--brand-primary-soft)]"
                    />
                  </div>

                  <div className="max-h-44 overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]">
                    {isOptionsLoading ? (
                      <div className="p-4 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        Searching catalog…
                      </div>
                    ) : ingredientOptions.length > 0 ? (
                      ingredientOptions.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => handleSelectIngredient(option)}
                          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[var(--text-primary)] truncate">
                              {option.name}
                            </p>
                            <p className="text-xs text-[var(--text-muted)]">
                              {formatCategoryLabel(option.category)} · Default:{' '}
                              {option.defaultUnit}
                            </p>
                          </div>
                        </button>
                      ))
                    ) : (
                      <p className="p-4 text-xs text-center text-[var(--text-muted)]">
                        No ingredients found for &ldquo;{debouncedSearch}&rdquo;.
                      </p>
                    )}
                  </div>
                </>
              )}

              {errors.ingredientId ? (
                <p role="alert" className="text-xs font-medium text-[var(--status-danger)]">
                  {errors.ingredientId}
                </p>
              ) : null}
            </div>
          )}

          {/* Quantity + Supported Unit */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="pantry-quantity"
                className="block text-sm font-medium text-[var(--text-primary)]"
              >
                Quantity
              </label>
              <input
                id="pantry-quantity"
                type="number"
                step="any"
                min="0"
                max={MAX_QUANTITY}
                value={quantity}
                onChange={(event) => {
                  setQuantity(event.target.value)
                  if (errors.quantity) setErrors((prev) => ({ ...prev, quantity: '' }))
                }}
                placeholder="e.g., 500"
                disabled={isSaving}
                aria-invalid={Boolean(errors.quantity)}
                className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--brand-primary)] focus:ring-3 focus:ring-[var(--brand-primary-soft)] disabled:opacity-60"
              />
              {errors.quantity ? (
                <p role="alert" className="text-xs font-medium text-[var(--status-danger)]">
                  {errors.quantity}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="pantry-unit"
                className="block text-sm font-medium text-[var(--text-primary)]"
              >
                Unit
              </label>
              <select
                id="pantry-unit"
                value={effectiveUnit}
                onChange={(event) => {
                  setUnit(event.target.value)
                  if (errors.unit) setErrors((prev) => ({ ...prev, unit: '' }))
                }}
                disabled={
                  isSaving ||
                  !selectedIngredientId ||
                  ingredientDetailQuery.isLoading ||
                  supportedUnits.length === 0
                }
                aria-invalid={Boolean(errors.unit)}
                className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)] focus:ring-3 focus:ring-[var(--brand-primary-soft)] disabled:opacity-60"
              >
                <option value="">
                  {!selectedIngredientId
                    ? 'Select ingredient first'
                    : ingredientDetailQuery.isLoading
                      ? 'Loading supported units…'
                      : 'Choose unit'}
                </option>
                {supportedUnits.map((supported) => (
                  <option key={supported} value={supported}>
                    {supported}
                  </option>
                ))}
              </select>
              {ingredientDetailQuery.isError ? (
                <p className="text-xs text-[var(--status-danger)]">
                  Could not load supported units for this ingredient.
                </p>
              ) : null}
              {errors.unit ? (
                <p role="alert" className="text-xs font-medium text-[var(--status-danger)]">
                  {errors.unit}
                </p>
              ) : null}
            </div>
          </div>

          {unitChanged ? (
            <p className="text-xs text-[var(--status-warning)] bg-[var(--status-warning-soft)] rounded-xl px-3 py-2">
              You changed the unit from <strong>{item.unit}</strong> to{' '}
              <strong>{effectiveUnit}</strong>. Your low-stock threshold below (or empty
              to disable) will be saved in <strong>{effectiveUnit}</strong>.
            </p>
          ) : null}

          {/* Expiry Date + Low-Stock Threshold */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="pantry-expiry"
                className="block text-sm font-medium text-[var(--text-primary)]"
              >
                Expiry date <span className="text-[var(--text-muted)] font-normal">(optional)</span>
              </label>
              <input
                id="pantry-expiry"
                type="date"
                value={expiryDate}
                onChange={(event) => setExpiryDate(event.target.value)}
                disabled={isSaving}
                className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)] focus:ring-3 focus:ring-[var(--brand-primary-soft)] disabled:opacity-60"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="pantry-threshold"
                className="block text-sm font-medium text-[var(--text-primary)]"
              >
                Low-stock alert{effectiveUnit ? ` (${effectiveUnit})` : ''}{' '}
                <span className="text-[var(--text-muted)] font-normal">(optional)</span>
              </label>
              <input
                id="pantry-threshold"
                type="number"
                step="any"
                min="0"
                value={lowStockThreshold}
                onChange={(event) => {
                  setLowStockThreshold(event.target.value)
                  if (errors.lowStockThreshold) {
                    setErrors((prev) => ({ ...prev, lowStockThreshold: '' }))
                  }
                }}
                placeholder="e.g., 100"
                disabled={isSaving}
                aria-invalid={Boolean(errors.lowStockThreshold)}
                className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--brand-primary)] focus:ring-3 focus:ring-[var(--brand-primary-soft)] disabled:opacity-60"
              />
              {errors.lowStockThreshold ? (
                <p role="alert" className="text-xs font-medium text-[var(--status-danger)]">
                  {errors.lowStockThreshold}
                </p>
              ) : null}
            </div>
          </div>

          {/* Notes */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="pantry-notes"
                className="block text-sm font-medium text-[var(--text-primary)]"
              >
                Notes <span className="text-[var(--text-muted)] font-normal">(optional)</span>
              </label>
              <span className="text-xs text-[var(--text-muted)]">
                {notes.length}/200
              </span>
            </div>
            <textarea
              id="pantry-notes"
              rows={2}
              maxLength={200}
              value={notes}
              onChange={(event) => {
                setNotes(event.target.value)
                if (errors.notes) setErrors((prev) => ({ ...prev, notes: '' }))
              }}
              placeholder="Brand, storage shelf, or prep reminders…"
              disabled={isSaving}
              className="w-full p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--brand-primary)] focus:ring-3 focus:ring-[var(--brand-primary-soft)] resize-none disabled:opacity-60"
            />
            {errors.notes ? (
              <p role="alert" className="text-xs font-medium text-[var(--status-danger)]">
                {errors.notes}
              </p>
            ) : null}
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
            <Button
              variant="secondary"
              size="md"
              onClick={onClose}
              disabled={isSaving}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={isSaving}
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>{isEdit ? 'Saving…' : 'Adding…'}</span>
                </>
              ) : isEdit ? (
                'Save changes'
              ) : (
                'Add to pantry'
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
