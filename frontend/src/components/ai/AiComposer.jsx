import { useId } from 'react'
import { Loader2, RotateCcw, SendHorizontal } from 'lucide-react'
import { AI_REQUEST_LIMITS } from './aiConstants'
import { Button } from '../ui/Button'

export function AiComposer({
  value = '',
  onChange,
  onSubmit,
  isLoading = false,
  disabled = false,
  onClear,
  hasMessages = false,
  placeholder = 'Ask about your pantry, recipes, or cooking techniques…',
  className = '',
}) {
  const inputId = useId()
  const hintId = useId()

  const text = typeof value === 'string' ? value : ''
  const maxChars = AI_REQUEST_LIMITS.MAX_MESSAGE_LENGTH
  const charCount = text.length
  const trimmedLength = text.trim().length
  const isNearLimit = charCount >= maxChars - 150
  const isAtLimit = charCount >= maxChars
  const canSubmit = !isLoading && !disabled && trimmedLength > 0 && charCount <= maxChars

  const triggerSubmit = () => {
    if (!canSubmit || typeof onSubmit !== 'function') {
      return
    }
    onSubmit(text.trim())
  }

  const handleFormSubmit = (event) => {
    event.preventDefault()
    triggerSubmit()
  }

  const handleKeyDown = (event) => {
    // Do not intercept Enter during IME composition (e.g., CJK input).
    if (event.nativeEvent?.isComposing || event.keyCode === 229) {
      return
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      triggerSubmit()
    }
  }

  const handleChange = (event) => {
    if (typeof onChange !== 'function') {
      return
    }
    const nextValue = event.target.value.slice(0, maxChars)
    onChange(nextValue)
  }

  return (
    <form
      onSubmit={handleFormSubmit}
      className={`surface-card rounded-2xl p-3 sm:p-3.5 space-y-2.5 ${className}`}
      aria-label="Send a message to the AI cooking assistant"
    >
      <label htmlFor={inputId} className="sr-only">
        Message to PantryAI cooking assistant
      </label>

      <textarea
        id={inputId}
        rows={2}
        value={text}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        disabled={disabled}
        maxLength={maxChars}
        placeholder={placeholder}
        aria-describedby={hintId}
        className="w-full min-h-[56px] max-h-[180px] resize-y rounded-xl bg-[var(--bg-subtle)]/70 border border-transparent px-3.5 py-2.5 text-base sm:text-sm leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:ring-3 focus:ring-[var(--brand-primary-soft)] transition-all duration-200 disabled:opacity-60 disabled:cursor-not-allowed"
      />

      <div className="flex items-center justify-between flex-wrap gap-2">
        <div
          id={hintId}
          className="flex items-center flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]"
        >
          <span className="hidden sm:inline">
            Enter to send · Shift+Enter for new line
          </span>
          <span
            aria-live="polite"
            className={`tabular-nums font-medium ${
              isAtLimit
                ? 'text-[var(--status-danger)]'
                : isNearLimit
                  ? 'text-[var(--status-warning)]'
                  : ''
            }`}
          >
            {charCount}/{maxChars}
          </span>
        </div>

        <div className="flex items-center gap-2 ml-auto">
          {onClear ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onClear}
              disabled={isLoading || (!hasMessages && charCount === 0)}
              aria-label="Start a new chat"
              className="min-h-[40px] sm:min-h-[34px]"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>New chat</span>
            </Button>
          ) : null}

          <Button
            type="submit"
            variant="primary"
            size="md"
            disabled={!canSubmit}
            aria-label={isLoading ? 'Sending message' : 'Send message'}
            className="min-h-[44px] sm:min-h-[40px] px-4 sm:px-5"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Sending…</span>
              </>
            ) : (
              <>
                <span>Send</span>
                <SendHorizontal className="w-4 h-4" aria-hidden="true" />
              </>
            )}
          </Button>
        </div>
      </div>
    </form>
  )
}
