import { useEffect } from 'react'
import { AlertCircle, Loader2, Trash2, X } from 'lucide-react'
import { Button } from '../ui/Button'

export function DeletePantryModal({
  item,
  isDeleting,
  errorMessage,
  onCancel,
  onConfirm,
}) {
  useEffect(() => {
    if (!item) return undefined
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !isDeleting) {
        onCancel()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [item, isDeleting, onCancel])

  if (!item) return null

  const ingredientName = item.ingredient?.name || 'this pantry item'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-pantry-title"
    >
      <div
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
        onClick={() => {
          if (!isDeleting) onCancel()
        }}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full max-w-md surface-card rounded-2xl p-6 space-y-5 animate-fade-in-up">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-[var(--status-danger-soft)] text-[var(--status-danger)] flex items-center justify-center shrink-0">
              <Trash2 className="w-5 h-5" aria-hidden="true" />
            </span>
            <div>
              <h2
                id="delete-pantry-title"
                className="text-base font-bold text-[var(--text-primary)]"
              >
                Remove from pantry?
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                This action cannot be undone.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            disabled={isDeleting}
            aria-label="Close dialog"
            className="h-8 w-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
          Are you sure you want to delete{' '}
          <span className="font-semibold text-[var(--text-primary)]">
            {ingredientName}
          </span>{' '}
          ({item.quantity} {item.unit}) from your pantry?
        </p>

        {errorMessage ? (
          <div
            role="alert"
            className="flex items-start gap-2 p-3 rounded-xl bg-[var(--status-danger-soft)] text-xs font-medium text-[var(--status-danger)]"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <Button
            variant="secondary"
            size="md"
            onClick={onCancel}
            disabled={isDeleting}
          >
            Cancel
          </Button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isDeleting}
            className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl text-sm font-semibold bg-[var(--status-danger)] text-white hover:opacity-92 transition-opacity cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--status-danger)]"
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Removing…</span>
              </>
            ) : (
              'Delete item'
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
