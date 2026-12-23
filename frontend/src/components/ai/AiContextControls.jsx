import { useId, useState } from 'react'
import { ChevronDown, ShieldCheck, SlidersHorizontal } from 'lucide-react'
import { AI_REQUEST_LIMITS, DEFAULT_AI_CONTEXT } from './aiConstants'

const SUBORDINATE_TOGGLES = [
  {
    key: 'includePantry',
    label: 'Include pantry',
    description: 'Share usable, low-stock, expiring, and expired items.',
  },
  {
    key: 'includePreferences',
    label: 'Include dietary preferences',
    description: 'Apply your saved diets, cuisines, and excluded ingredients.',
  },
  {
    key: 'includeRecipes',
    label: 'Include recommended recipes',
    description: 'Match validated PantryAI recipes against your pantry.',
  },
  {
    key: 'includeMealPlan',
    label: 'Include meal plans',
    description: 'Include active scheduled meals and shopping summary.',
  },
]

function clampExpiryDays(rawValue) {
  const numeric = Number(rawValue)
  if (!Number.isFinite(numeric)) {
    return DEFAULT_AI_CONTEXT.expiringSoonDays
  }
  return Math.min(
    AI_REQUEST_LIMITS.MAX_EXPIRING_SOON_DAYS,
    Math.max(AI_REQUEST_LIMITS.MIN_EXPIRING_SOON_DAYS, Math.round(numeric)),
  )
}

export function AiContextControls({
  value = DEFAULT_AI_CONTEXT,
  onChange,
  disabled = false,
  defaultExpanded = false,
  className = '',
}) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const panelId = useId()
  const masterId = useId()
  const daysInputId = useId()

  const current = {
    ...DEFAULT_AI_CONTEXT,
    ...(value && typeof value === 'object' ? value : {}),
  }

  const masterDisabled = disabled
  const subordinateDisabled = disabled || !current.useKitchenContext

  const updateField = (field, nextFieldValue) => {
    if (typeof onChange !== 'function') {
      return
    }
    onChange({
      ...current,
      [field]: nextFieldValue,
    })
  }

  const activeSectionsCount = SUBORDINATE_TOGGLES.filter(
    (item) => current[item.key],
  ).length

  const summaryText = current.useKitchenContext
    ? `${activeSectionsCount} of ${SUBORDINATE_TOGGLES.length} sources · ${current.expiringSoonDays}d expiry`
    : 'Kitchen context off (general cooking)'

  return (
    <section
      aria-label="Kitchen context settings"
      className={`surface-card rounded-2xl overflow-hidden ${className}`}
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        aria-controls={panelId}
        className="w-full flex items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-[var(--bg-subtle)]/60 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--brand-primary)]"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-xl bg-[var(--brand-sage-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
            <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[var(--text-primary)] leading-tight">
              Kitchen context
            </p>
            <p className="text-xs text-[var(--text-muted)] truncate mt-0.5">
              {summaryText}
            </p>
          </div>
        </div>

        <ChevronDown
          className={`w-4 h-4 text-[var(--text-secondary)] shrink-0 transition-transform duration-200 ${
            expanded ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {expanded ? (
        <div
          id={panelId}
          className="px-4 pb-4 pt-2 border-t border-[var(--border-subtle)] space-y-4"
        >
          {/* Master toggle */}
          <label
            htmlFor={masterId}
            className={`flex items-start justify-between gap-3 p-3 rounded-xl bg-[var(--bg-subtle)]/75 border border-[var(--border-subtle)] ${
              masterDisabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
            }`}
          >
            <div className="min-w-0">
              <span className="block text-sm font-semibold text-[var(--text-primary)]">
                Use kitchen context
              </span>
              <span className="block text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                Ground answers in your account&apos;s own PantryAI data. Other
                accounts are never accessed.
              </span>
            </div>
            <input
              id={masterId}
              type="checkbox"
              checked={Boolean(current.useKitchenContext)}
              disabled={masterDisabled}
              onChange={(event) =>
                updateField('useKitchenContext', event.target.checked)
              }
              className="mt-1 h-4.5 w-4.5 rounded accent-[var(--brand-primary)] shrink-0 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
            />
          </label>

          {/* Subordinate kitchen-context controls (values preserved when disabled) */}
          <fieldset
            disabled={subordinateDisabled}
            className={`space-y-3 transition-opacity duration-200 ${
              subordinateDisabled ? 'opacity-50' : ''
            }`}
          >
            <legend className="sr-only">Included kitchen context sections</legend>

            <div className="space-y-2">
              {SUBORDINATE_TOGGLES.map((item) => {
                const inputId = `${panelId}-${item.key}`
                return (
                  <label
                    key={item.key}
                    htmlFor={inputId}
                    className={`flex items-start gap-2.5 px-2.5 py-2 rounded-xl transition-colors ${
                      subordinateDisabled
                        ? 'cursor-not-allowed'
                        : 'hover:bg-[var(--bg-subtle)] cursor-pointer'
                    }`}
                  >
                    <input
                      id={inputId}
                      type="checkbox"
                      checked={Boolean(current[item.key])}
                      disabled={subordinateDisabled}
                      onChange={(event) =>
                        updateField(item.key, event.target.checked)
                      }
                      className="mt-0.5 h-4 w-4 rounded accent-[var(--brand-primary)] shrink-0 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-[var(--text-primary)] leading-snug">
                        {item.label}
                      </span>
                      <span className="block text-xs text-[var(--text-muted)] leading-snug mt-0.5">
                        {item.description}
                      </span>
                    </span>
                  </label>
                )
              })}
            </div>

            {/* Expiry window */}
            <div className="px-2.5 pt-2 border-t border-[var(--border-subtle)] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={daysInputId}
                  className="text-xs font-semibold text-[var(--text-primary)]"
                >
                  Expiry alert window
                </label>
                <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] tabular-nums">
                  {current.expiringSoonDays}{' '}
                  {current.expiringSoonDays === 1 ? 'day' : 'days'}
                </span>
              </div>
              <input
                id={daysInputId}
                type="range"
                min={AI_REQUEST_LIMITS.MIN_EXPIRING_SOON_DAYS}
                max={AI_REQUEST_LIMITS.MAX_EXPIRING_SOON_DAYS}
                step={1}
                value={current.expiringSoonDays}
                disabled={subordinateDisabled}
                onChange={(event) =>
                  updateField(
                    'expiringSoonDays',
                    clampExpiryDays(event.target.value),
                  )
                }
                aria-valuemin={AI_REQUEST_LIMITS.MIN_EXPIRING_SOON_DAYS}
                aria-valuemax={AI_REQUEST_LIMITS.MAX_EXPIRING_SOON_DAYS}
                aria-valuenow={current.expiringSoonDays}
                className="w-full accent-[var(--brand-primary)] cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] rounded"
              />
              <div className="flex justify-between text-[11px] text-[var(--text-muted)] tabular-nums">
                <span>{AI_REQUEST_LIMITS.MIN_EXPIRING_SOON_DAYS} day</span>
                <span>{AI_REQUEST_LIMITS.MAX_EXPIRING_SOON_DAYS} days</span>
              </div>
            </div>
          </fieldset>

          {/* Persistent allergy-safety note */}
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-[var(--brand-primary-soft)]/70 border border-[var(--brand-primary)]/15">
            <ShieldCheck
              className="w-4 h-4 text-[var(--brand-primary)] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Declared allergies remain enforced server-side during recipe
              matching, even when dietary preferences are turned off. Metadata
              cannot guarantee zero cross-contamination.
            </p>
          </div>
        </div>
      ) : null}
    </section>
  )
}
