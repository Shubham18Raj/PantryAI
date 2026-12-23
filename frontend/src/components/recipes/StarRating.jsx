import { useState } from 'react'
import { Star } from 'lucide-react'

const STARS = [1, 2, 3, 4, 5]

const SIZE_CLASSES = {
  sm: 'w-3.5 h-3.5',
  md: 'w-[18px] h-[18px]',
  lg: 'w-6 h-6',
}

export function StarRating({
  value = 0,
  onChange,
  readOnly = false,
  size = 'md',
  label = 'Rating',
  disabled = false,
  className = '',
}) {
  const [hoverValue, setHoverValue] = useState(0)
  const numericValue = Number.isFinite(Number(value)) ? Math.max(0, Math.min(5, Number(value))) : 0
  const iconClass = SIZE_CLASSES[size] || SIZE_CLASSES.md
  const isInteractive = !readOnly && typeof onChange === 'function'

  if (!isInteractive) {
    const roundedLabel = numericValue.toFixed(1).replace(/\.0$/, '')
    return (
      <span
        role="img"
        aria-label={`${roundedLabel} out of 5 stars`}
        className={`inline-flex items-center gap-0.5 shrink-0 ${className}`}
      >
        {STARS.map((star) => {
          const fillPercent = Math.max(0, Math.min(100, (numericValue - (star - 1)) * 100))
          return (
            <span key={star} className="relative inline-flex" aria-hidden="true">
              <Star
                className={`${iconClass} text-[var(--border-strong)]`}
                strokeWidth={1.75}
              />
              {fillPercent > 0 ? (
                <span
                  className="absolute inset-y-0 left-0 overflow-hidden"
                  style={{ width: `${fillPercent}%` }}
                >
                  <Star
                    className={`${iconClass} text-[var(--status-warning)] fill-[var(--status-warning)]`}
                    strokeWidth={1.75}
                  />
                </span>
              ) : null}
            </span>
          )
        })}
      </span>
    )
  }

  const activeValue = hoverValue || numericValue

  const handleKeyDown = (event, star) => {
    if (disabled) return
    let nextValue = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      nextValue = Math.min(5, star + 1)
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      nextValue = Math.max(1, star - 1)
    } else if (event.key === 'Home') {
      nextValue = 1
    } else if (event.key === 'End') {
      nextValue = 5
    } else if (event.key === ' ' || event.key === 'Enter') {
      nextValue = star
    }

    if (nextValue !== null) {
      event.preventDefault()
      onChange(nextValue)
      const radioButtons = event.currentTarget
        .closest('[role="radiogroup"]')
        ?.querySelectorAll('[role="radio"]')
      radioButtons?.[nextValue - 1]?.focus()
    }
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      onMouseLeave={() => setHoverValue(0)}
      className={`inline-flex items-center gap-1 ${className}`}
    >
      {STARS.map((star) => {
        const isFilled = star <= activeValue
        const isChecked = Math.round(numericValue) === star
        const isTabTarget = numericValue > 0 ? isChecked : star === 1

        return (
          <button
            key={star}
            type="button"
            role="radio"
            aria-checked={isChecked}
            aria-label={`${star} star${star === 1 ? '' : 's'}`}
            tabIndex={disabled ? -1 : isTabTarget ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(star)}
            onMouseEnter={() => !disabled && setHoverValue(star)}
            onFocus={() => !disabled && setHoverValue(star)}
            onBlur={() => setHoverValue(0)}
            onKeyDown={(event) => handleKeyDown(event, star)}
            className="p-1 rounded-lg transition-transform duration-150 cursor-pointer hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
          >
            <Star
              className={`${iconClass} transition-colors duration-150 ${
                isFilled
                  ? 'text-[var(--status-warning)] fill-[var(--status-warning)]'
                  : 'text-[var(--border-strong)] hover:text-[var(--status-warning)]'
              }`}
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </button>
        )
      })}
    </div>
  )
}
