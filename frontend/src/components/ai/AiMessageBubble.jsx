import { useEffect, useId, useRef, useState } from 'react'
import {
  AlertCircle,
  Check,
  ChevronDown,
  Clock,
  Copy,
  Database,
  Loader2,
  RotateCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { AI_GENERATION_MODES } from './aiConstants'
import { Button } from '../ui/Button'
import { Skeleton } from '../ui/Skeleton'

function formatDuration(durationMs) {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) {
    return null
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)} ms`
  }
  return `${(durationMs / 1000).toFixed(1)} s`
}

function renderInlineFormatting(text, keyPrefix) {
  // Pure string tokenization returning React nodes only (never raw HTML).
  const nodes = []
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g
  let lastIndex = 0
  let match

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index))
    }
    const token = match[0]
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      nodes.push(
        <strong
          key={`${keyPrefix}-b-${match.index}`}
          className="font-semibold text-[var(--text-primary)]"
        >
          {token.slice(2, -2)}
        </strong>,
      )
    } else if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${match.index}`}
          className="px-1.5 py-0.5 rounded-md bg-[var(--bg-subtle)] text-[var(--text-primary)] text-[0.875em] font-mono"
        >
          {token.slice(1, -1)}
        </code>,
      )
    } else {
      nodes.push(token)
    }
    lastIndex = match.index + token.length
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex))
  }

  return nodes
}

function renderSafeMarkdownBlocks(content) {
  if (typeof content !== 'string' || content.length === 0) {
    return null
  }

  const lines = content.replace(/\r\n/g, '\n').split('\n')
  const blocks = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    // Heading lines (#, ##, ###)
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/)
    if (headingMatch) {
      const level = headingMatch[1].length
      const headingClass =
        level === 1
          ? 'text-base font-bold text-[var(--text-primary)] mt-1'
          : 'text-sm font-semibold text-[var(--text-primary)] mt-1'
      blocks.push(
        <p key={`h-${i}`} className={headingClass}>
          {renderInlineFormatting(headingMatch[2], `h-${i}`)}
        </p>,
      )
      i += 1
      continue
    }

    // Unordered bullet lists (-, *, •)
    if (/^[-*•]\s+/.test(trimmed)) {
      const items = []
      const startIndex = i
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''))
        i += 1
      }
      blocks.push(
        <ul
          key={`ul-${startIndex}`}
          className="list-disc pl-5 space-y-1 text-sm leading-relaxed text-[var(--text-primary)]"
        >
          {items.map((itemText, idx) => (
            <li key={`li-${startIndex}-${idx}`} className="break-words">
              {renderInlineFormatting(itemText, `li-${startIndex}-${idx}`)}
            </li>
          ))}
        </ul>,
      )
      continue
    }

    // Ordered lists (1. item)
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = []
      const startIndex = i
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''))
        i += 1
      }
      blocks.push(
        <ol
          key={`ol-${startIndex}`}
          className="list-decimal pl-5 space-y-1 text-sm leading-relaxed text-[var(--text-primary)]"
        >
          {items.map((itemText, idx) => (
            <li key={`oli-${startIndex}-${idx}`} className="break-words">
              {renderInlineFormatting(itemText, `oli-${startIndex}-${idx}`)}
            </li>
          ))}
        </ol>,
      )
      continue
    }

    // Regular paragraph preserving single line breaks
    const paragraphLines = []
    const startIndex = i
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,3})\s+/.test(lines[i].trim()) &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      paragraphLines.push(lines[i])
      i += 1
    }
    blocks.push(
      <p
        key={`p-${startIndex}`}
        className="text-sm leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap break-words"
      >
        {paragraphLines.map((pLine, idx) => (
          <span key={`pl-${startIndex}-${idx}`}>
            {idx > 0 ? <br /> : null}
            {renderInlineFormatting(pLine, `pl-${startIndex}-${idx}`)}
          </span>
        ))}
      </p>,
    )
  }

  return blocks
}

function buildContextChips(contextUsed, isDeterministic) {
  if (!contextUsed || typeof contextUsed !== 'object') {
    return []
  }

  const candidates = [
    {
      key: 'pantryItemsIncluded',
      label: 'Pantry items',
      value: contextUsed.pantryItemsIncluded,
      alwaysShow: false,
    },
    {
      key: 'pantryItemsTruncated',
      label: 'Pantry truncated',
      value: contextUsed.pantryItemsTruncated,
      alwaysShow: false,
    },
    {
      key: 'expiredItemsCount',
      label: 'Expired items',
      value: contextUsed.expiredItemsCount,
      alwaysShow: false,
    },
    {
      key: 'expiringSoonCount',
      label: 'Expiring soon',
      value: contextUsed.expiringSoonCount,
      alwaysShow: false,
    },
    {
      key: 'recommendedRecipesIncluded',
      label: 'Validated recipes',
      value: contextUsed.recommendedRecipesIncluded,
      alwaysShow: isDeterministic,
    },
    {
      key: 'plannedMealsIncluded',
      label: 'Planned meals',
      value: contextUsed.plannedMealsIncluded,
      alwaysShow: false,
    },
    {
      key: 'shoppingListToBuyCount',
      label: 'Shopping to buy',
      value: contextUsed.shoppingListToBuyCount,
      alwaysShow: false,
    },
  ]

  return candidates.filter((entry) => {
    if (typeof entry.value !== 'number' || !Number.isFinite(entry.value)) {
      return false
    }
    return entry.alwaysShow || entry.value > 0
  })
}

export function AiMessageBubble({ message, onRetry, className = '' }) {
  const [copied, setCopied] = useState(false)
  const [contextExpanded, setContextExpanded] = useState(false)
  const copyTimerRef = useRef(null)
  const contextPanelId = useId()

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  if (!message || typeof message !== 'object') {
    return null
  }

  const { role, content, status, metadata, errorMessage } = message
  const isUser = role === 'user'
  const isPending = status === 'pending'
  const isError = status === 'error'
  const isDeterministic =
    metadata?.generationMode === AI_GENERATION_MODES.DETERMINISTIC_FALLBACK
  const durationLabel = formatDuration(metadata?.durationMs)
  const contextChips = buildContextChips(metadata?.contextUsed, isDeterministic)
  const safetyNotice =
    typeof metadata?.safetyNotice === 'string' && metadata.safetyNotice.trim()
      ? metadata.safetyNotice.trim()
      : null
  const modelName =
    !isDeterministic &&
    typeof metadata?.model === 'string' &&
    metadata.model.trim()
      ? metadata.model.trim()
      : null

  const handleCopy = async () => {
    if (typeof content !== 'string' || !content.trim()) {
      return
    }
    try {
      await navigator.clipboard.writeText(content)
      setCopied(true)
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = setTimeout(() => {
        setCopied(false)
      }, 2000)
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  }

  if (isUser) {
    return (
      <div className={`flex justify-end animate-fade-in-up ${className}`}>
        <div className="max-w-[88%] sm:max-w-[78%] space-y-1.5">
          <div
            className={`rounded-2xl rounded-tr-md px-4 py-3 border text-sm leading-relaxed whitespace-pre-wrap break-words ${
              isError
                ? 'bg-[var(--status-danger-soft)]/70 border-[var(--status-danger)]/35 text-[var(--text-primary)]'
                : 'bg-[var(--brand-primary-soft)] border-[var(--brand-primary)]/15 text-[var(--text-primary)]'
            }`}
          >
            <span className="sr-only">You: </span>
            {content}
          </div>

          {isPending ? (
            <div className="flex items-center justify-end gap-1.5 text-[11px] text-[var(--text-muted)] pr-1">
              <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
              <span>Sending…</span>
            </div>
          ) : null}

          {isError ? (
            <div className="flex items-center justify-end flex-wrap gap-2 pr-1">
              <span className="inline-flex items-center gap-1 text-xs text-[var(--status-danger)]">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{errorMessage || 'Failed to send message.'}</span>
              </span>
              {onRetry ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onRetry(message)}
                  aria-label="Retry sending message"
                >
                  <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Retry</span>
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    )
  }

  // Assistant pending state
  if (isPending) {
    return (
      <div
        className={`flex justify-start animate-fade-in-up ${className}`}
        role="status"
        aria-live="polite"
      >
        <div className="surface-card rounded-2xl rounded-tl-md p-4 w-full max-w-[92%] sm:max-w-[78%] space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
            <Loader2
              className="w-3.5 h-3.5 text-[var(--brand-primary)] animate-spin"
              aria-hidden="true"
            />
            <span>Thinking…</span>
          </div>
          <div className="space-y-2">
            <Skeleton className="h-3.5 w-11/12" />
            <Skeleton className="h-3.5 w-4/5" />
            <Skeleton className="h-3.5 w-2/3" />
          </div>
        </div>
      </div>
    )
  }

  // Assistant error state
  if (isError) {
    return (
      <div
        className={`flex justify-start animate-fade-in-up ${className}`}
        role="alert"
      >
        <div className="rounded-2xl rounded-tl-md p-4 w-full max-w-[92%] sm:max-w-[82%] bg-[var(--status-danger-soft)]/60 border border-[var(--status-danger)]/35 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle
              className="w-4.5 h-4.5 text-[var(--status-danger)] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                Could not get a response
              </p>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed break-words">
                {errorMessage || content || 'Please try again in a moment.'}
              </p>
            </div>
          </div>
          {onRetry ? (
            <div className="flex justify-start pl-7">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onRetry(message)}
              >
                <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Retry</span>
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <article
      className={`flex justify-start animate-fade-in-up ${className}`}
      aria-label={isDeterministic ? 'Verified Pantry Summary' : 'AI Assistant message'}
    >
      <div
        className={`surface-card rounded-2xl rounded-tl-md p-4 w-full max-w-[95%] sm:max-w-[85%] space-y-3 ${
          isDeterministic ? 'border-l-4 border-l-[var(--brand-sage)]' : ''
        }`}
      >
        {/* Header badge + metadata actions */}
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center flex-wrap gap-2 min-w-0">
            {isDeterministic ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Verified Pantry Summary</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-[var(--bg-subtle)] text-[var(--text-primary)]">
                <Sparkles
                  className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0"
                  aria-hidden="true"
                />
                <span>AI Assistant</span>
              </span>
            )}

            {modelName ? (
              <span className="text-[11px] font-medium text-[var(--text-muted)] px-2 py-0.5 rounded-full border border-[var(--border-subtle)]">
                {modelName}
              </span>
            ) : null}

            {durationLabel ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] tabular-nums">
                <Clock className="w-3 h-3" aria-hidden="true" />
                <span>{durationLabel}</span>
              </span>
            ) : null}
          </div>

          <button
            type="button"
            onClick={handleCopy}
            aria-label={copied ? 'Response copied' : 'Copy response'}
            className="inline-flex items-center gap-1 h-7 px-2 rounded-lg text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-[var(--status-success)]" aria-hidden="true" />
                <span className="text-[var(--status-success)]">Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>

        {/* Truthful source statement for deterministic fallback */}
        {isDeterministic ? (
          <p className="text-xs text-[var(--brand-primary)] bg-[var(--brand-sage-soft)] border border-[var(--brand-sage)]/25 rounded-xl px-3 py-2 leading-relaxed">
            Generated directly from verified PantryAI backend kitchen data —
            Ollama was not called.
          </p>
        ) : null}

        {/* Safe message body */}
        <div className="space-y-2.5">{renderSafeMarkdownBlocks(content)}</div>

        {!isDeterministic && metadata?.finishReason === 'length' ? (
          <p className="text-xs text-[var(--status-warning)]">
            Response stopped early because it reached the maximum output length.
          </p>
        ) : null}

        {/* Expandable context metadata */}
        {contextChips.length > 0 ? (
          <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
            <button
              type="button"
              onClick={() => setContextExpanded((prev) => !prev)}
              aria-expanded={contextExpanded}
              aria-controls={contextPanelId}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] rounded-md"
            >
              <Database className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Context used</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-200 ${
                  contextExpanded ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {contextExpanded ? (
              <div
                id={contextPanelId}
                className="flex flex-wrap gap-1.5 pt-0.5"
              >
                {contextChips.map((chip) => (
                  <span
                    key={chip.key}
                    className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] tabular-nums"
                  >
                    <span>{chip.label}:</span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {chip.value}
                    </span>
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Safety notice */}
        {safetyNotice ? (
          <p className="text-[11px] text-[var(--text-muted)] leading-relaxed pt-1">
            {safetyNotice}
          </p>
        ) : null}
      </div>
    </article>
  )
}
