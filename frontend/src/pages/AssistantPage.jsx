import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  ChefHat,
  Package,
  RefreshCw,
  RotateCcw,
  Sparkles,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '../context/useAuth'
import { useAiChatMutation, useAiStatus } from '../hooks/useAi'
import {
  AI_REQUEST_LIMITS,
  DEFAULT_AI_CONTEXT,
  SUGGESTED_AI_PROMPTS,
  buildConversationHistoryPayload,
  getAiErrorMessage,
} from '../components/ai/aiConstants'
import { AiStatusBadge } from '../components/ai/AiStatusBadge'
import { AiContextControls } from '../components/ai/AiContextControls'
import { AiMessageBubble } from '../components/ai/AiMessageBubble'
import { AiComposer } from '../components/ai/AiComposer'
import { Button } from '../components/ui/Button'

const PANTRY_PROMPTS = SUGGESTED_AI_PROMPTS.filter(
  (item) => item.category === 'pantry',
)
const GENERAL_PROMPTS = SUGGESTED_AI_PROMPTS.filter(
  (item) => item.category === 'general',
)

let fallbackIdCounter = 0

function createMessageId() {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID()
  }
  fallbackIdCounter += 1
  return `ai-msg-${Date.now()}-${fallbackIdCounter}`
}

function getStatusNotice(statusQuery, statusData) {
  if (statusQuery.isLoading) {
    return null
  }
  if (statusQuery.isError) {
    return {
      tone: 'warning',
      text: 'Could not verify local LLM status right now. Pantry-based checks may still respond while status is unavailable.',
    }
  }
  if (!statusData) {
    return null
  }
  if (statusData.enabled === false) {
    return {
      tone: 'neutral',
      text: 'The AI assistant service is currently disabled on the server. Check back once it is re-enabled.',
    }
  }
  if (statusData.ollamaAvailable === false) {
    return {
      tone: 'warning',
      text: 'The local Ollama LLM service is offline. General AI replies are unavailable right now, though verified PantryAI fallback responses may still work.',
    }
  }
  if (statusData.modelInstalled === false) {
    const modelLabel =
      typeof statusData.model === 'string' && statusData.model.trim()
        ? ` (${statusData.model.trim()})`
        : ''
    return {
      tone: 'warning',
      text: `The configured local model${modelLabel} is not installed. General AI replies are unavailable, though verified PantryAI fallback responses may still work.`,
    }
  }
  return null
}

function extractAssistantMessage(response) {
  const payloadData = response?.data
  const replyText =
    typeof payloadData?.reply === 'string' && payloadData.reply.trim().length > 0
      ? payloadData.reply
      : ''

  if (!replyText) {
    throw new Error('Missing reply in AI response')
  }

  const rawMeta =
    payloadData.metadata && typeof payloadData.metadata === 'object'
      ? payloadData.metadata
      : {}

  return {
    id: createMessageId(),
    role: 'assistant',
    content: replyText,
    status: 'sent',
    createdAt: new Date().toISOString(),
    metadata: {
      model: payloadData.model ?? null,
      provider: payloadData.provider ?? null,
      finishReason: rawMeta.finishReason ?? null,
      durationMs: rawMeta.durationMs ?? null,
      historyMessagesUsed: rawMeta.historyMessagesUsed ?? 0,
      contextUsed: rawMeta.contextUsed ?? null,
      safetyNotice: rawMeta.safetyNotice ?? null,
      generationMode: rawMeta.generationMode ?? null,
    },
  }
}

export function AssistantPage({ onNavigate }) {
  const { user, isAuthenticated } = useAuth()
  const activeUserId = isAuthenticated ? user?.id || null : null

  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [contextOptions, setContextOptions] = useState(() => ({
    ...DEFAULT_AI_CONTEXT,
  }))
  const [isSending, setIsSending] = useState(false)

  const messagesRef = useRef(messages)
  const inFlightRef = useRef(false)
  const conversationVersionRef = useRef(0)
  const lastUserIdRef = useRef(activeUserId)
  const threadContainerRef = useRef(null)

  const statusQuery = useAiStatus()
  const chatMutation = useAiChatMutation()

  const statusData = statusQuery.data?.data ?? null
  const statusNotice = getStatusNotice(statusQuery, statusData)

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  // Clear in-memory conversation whenever the authenticated user changes or signs out.
  useEffect(() => {
    if (lastUserIdRef.current !== activeUserId) {
      lastUserIdRef.current = activeUserId
      conversationVersionRef.current += 1
      inFlightRef.current = false
      setIsSending(false)
      setMessages([])
      setDraft('')
      messagesRef.current = []
    }
  }, [activeUserId])

  // Keep the empty welcome screen anchored at scrollTop = 0, and scroll to the
  // latest message inside the thread container when the conversation grows.
  useEffect(() => {
    const container = threadContainerRef.current
    if (!container) {
      return
    }
    if (messages.length === 0) {
      container.scrollTop = 0
      return
    }
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    container.scrollTo({
      top: container.scrollHeight,
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    })
  }, [messages.length])

  const handleRefreshStatus = () => {
    statusQuery.refetch()
  }

  const handleNewChat = () => {
    conversationVersionRef.current += 1
    inFlightRef.current = false
    setIsSending(false)
    setMessages([])
    setDraft('')
    messagesRef.current = []
    if (threadContainerRef.current) {
      threadContainerRef.current.scrollTop = 0
    }
  }

  const sendRequest = async ({ userMsgId, text, historyPayload, requestContext }) => {
    const requestVersion = conversationVersionRef.current
    const pendingAssistantId = createMessageId()

    inFlightRef.current = true
    setIsSending(true)

    setMessages((prev) => [
      ...prev,
      {
        id: pendingAssistantId,
        role: 'assistant',
        content: '',
        status: 'pending',
        createdAt: new Date().toISOString(),
        metadata: null,
      },
    ])

    try {
      const response = await chatMutation.mutateAsync({
        message: text,
        conversationHistory: historyPayload,
        context: requestContext,
      })

      if (conversationVersionRef.current !== requestVersion) {
        return
      }

      const assistantMessage = extractAssistantMessage(response)

      setMessages((prev) =>
        prev.map((entry) => {
          if (entry.id === userMsgId) {
            return { ...entry, status: 'sent', errorMessage: undefined }
          }
          if (entry.id === pendingAssistantId) {
            return assistantMessage
          }
          return entry
        }),
      )
    } catch (error) {
      if (conversationVersionRef.current !== requestVersion) {
        return
      }

      const safeError = getAiErrorMessage(error)
      setMessages((prev) =>
        prev
          .filter((entry) => entry.id !== pendingAssistantId)
          .map((entry) =>
            entry.id === userMsgId
              ? { ...entry, status: 'error', errorMessage: safeError }
              : entry,
          ),
      )
    } finally {
      if (conversationVersionRef.current === requestVersion) {
        inFlightRef.current = false
        setIsSending(false)
      }
    }
  }

  const handleSubmit = async (rawText) => {
    if (inFlightRef.current || isSending || chatMutation.isPending) {
      return
    }

    const trimmed = typeof rawText === 'string' ? rawText.trim() : ''
    if (!trimmed) {
      return
    }
    if (trimmed.length > AI_REQUEST_LIMITS.MAX_MESSAGE_LENGTH) {
      toast.error(
        `Messages cannot exceed ${AI_REQUEST_LIMITS.MAX_MESSAGE_LENGTH} characters.`,
      )
      return
    }

    const requestContext = { ...contextOptions }
    const historyPayload = buildConversationHistoryPayload(
      messagesRef.current,
      requestContext,
    )
    const userMsgId = createMessageId()
    const userMessage = {
      id: userMsgId,
      role: 'user',
      content: trimmed,
      status: 'pending',
      createdAt: new Date().toISOString(),
    }

    setDraft('')
    setMessages((prev) => [...prev, userMessage])

    await sendRequest({
      userMsgId,
      text: trimmed,
      historyPayload,
      requestContext,
    })
  }

  const handleRetry = async (failedMessage) => {
    if (
      inFlightRef.current ||
      isSending ||
      chatMutation.isPending ||
      !failedMessage?.id
    ) {
      return
    }

    const currentMessages = messagesRef.current
    const failedIndex = currentMessages.findIndex(
      (entry) =>
        entry.id === failedMessage.id &&
        entry.role === 'user' &&
        entry.status === 'error',
    )
    if (failedIndex === -1) {
      return
    }

    const target = currentMessages[failedIndex]
    const requestContext = { ...contextOptions }
    // Rebuild history strictly from eligible messages preceding the failed attempt.
    const priorMessages = currentMessages.slice(0, failedIndex)
    const historyPayload = buildConversationHistoryPayload(
      priorMessages,
      requestContext,
    )

    setMessages((prev) =>
      prev.map((entry) =>
        entry.id === target.id
          ? { ...entry, status: 'pending', errorMessage: undefined }
          : entry,
      ),
    )

    await sendRequest({
      userMsgId: target.id,
      text: target.content,
      historyPayload,
      requestContext,
    })
  }

  const handleSuggestionClick = (promptText) => {
    if (inFlightRef.current || isSending || chatMutation.isPending) {
      return
    }
    setDraft(promptText)
    handleSubmit(promptText)
  }

  const hasMessages = messages.length > 0

  return (
    <section
      aria-label="AI Kitchen Assistant"
      className="space-y-4 sm:space-y-5 animate-fade-in-up"
    >
      {/* Compact page header */}
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
              <ChefHat className="w-5 h-5" aria-hidden="true" />
            </span>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--text-primary)] truncate">
              AI Kitchen Assistant
            </h1>
          </div>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Your personal companion for smarter cooking.
          </p>
        </div>

        <div className="flex items-center flex-wrap gap-2">
          <AiStatusBadge
            data={statusData}
            isLoading={statusQuery.isLoading}
            isFetching={statusQuery.isFetching}
            isError={statusQuery.isError}
            onRefresh={handleRefreshStatus}
          />
          <Button
            variant="secondary"
            size="sm"
            onClick={handleNewChat}
            disabled={isSending || (!hasMessages && draft.length === 0)}
            aria-label="Start a new chat"
            className="h-8 rounded-full px-3"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>New chat</span>
          </Button>
        </div>
      </header>

      {/* Main responsive workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_310px] gap-4 sm:gap-5 items-start">
        {/* Mobile/tablet collapsible context controls */}
        <div className="xl:hidden">
          <AiContextControls
            value={contextOptions}
            onChange={setContextOptions}
            disabled={isSending}
            defaultExpanded={false}
          />
        </div>

        {/* Conversation column */}
        <div className="min-w-0 flex flex-col gap-3 xl:h-[calc(100vh-196px)] xl:min-h-[560px]">
          {statusNotice ? (
            <div
              role="status"
              aria-live="polite"
              className={`flex items-start justify-between flex-wrap gap-2.5 px-4 py-3 rounded-2xl border text-xs leading-relaxed ${
                statusNotice.tone === 'warning'
                  ? 'bg-[var(--status-warning-soft)] border-[var(--status-warning)]/25 text-[var(--text-primary)]'
                  : 'bg-[var(--bg-subtle)] border-[var(--border-strong)] text-[var(--text-secondary)]'
              }`}
            >
              <span className="flex items-start gap-2 min-w-0 flex-1">
                <AlertTriangle
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    statusNotice.tone === 'warning'
                      ? 'text-[var(--status-warning)]'
                      : 'text-[var(--text-muted)]'
                  }`}
                  aria-hidden="true"
                />
                <span>{statusNotice.text}</span>
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleRefreshStatus}
                disabled={statusQuery.isFetching}
                className="shrink-0"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    statusQuery.isFetching ? 'animate-spin' : ''
                  }`}
                  aria-hidden="true"
                />
                <span>Retry status</span>
              </Button>
            </div>
          ) : null}

          {/* Scrollable conversation thread */}
          <div className="surface-card rounded-2xl flex-1 min-h-[340px] xl:min-h-0 flex flex-col overflow-hidden">
            <div
              ref={threadContainerRef}
              role="log"
              aria-live="polite"
              aria-relevant="additions text"
              aria-label="Conversation messages"
              className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 space-y-3"
            >
              {!hasMessages ? (
                <div className="flex flex-col justify-start max-w-2xl mx-auto space-y-4">
                  <div className="text-center space-y-1.5">
                    <div className="inline-flex items-center justify-center gap-2.5">
                      <span className="w-9 h-9 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
                        <Sparkles className="w-4.5 h-4.5" aria-hidden="true" />
                      </span>
                      <h2 className="text-base sm:text-lg font-semibold text-[var(--text-primary)]">
                        How can I help in your kitchen today?
                      </h2>
                    </div>
                    <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-xl mx-auto leading-relaxed">
                      Ask what you can cook with your stocked ingredients, check
                      expiring items, or explore cooking techniques. Pantry
                      recipe matches are validated by PantryAI.
                    </p>
                  </div>

                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] px-0.5">
                        Pantry-aware
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {PANTRY_PROMPTS.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            disabled={isSending}
                            onClick={() => handleSuggestionClick(item.prompt)}
                            className="text-left px-3 py-2.5 rounded-xl bg-[var(--bg-subtle)]/75 border border-[var(--border-subtle)] hover:border-[var(--brand-primary)]/40 hover:bg-[var(--brand-primary-soft)]/50 transition-all duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                          >
                            <span className="block text-xs font-semibold text-[var(--brand-primary)]">
                              {item.label}
                            </span>
                            <span className="block text-[13px] sm:text-sm text-[var(--text-primary)] mt-0.5 leading-snug">
                              {item.prompt}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] px-0.5">
                        General cooking
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {GENERAL_PROMPTS.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            disabled={isSending}
                            onClick={() => handleSuggestionClick(item.prompt)}
                            className="text-left px-3 py-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]/60 transition-all duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                          >
                            <span className="block text-xs font-semibold text-[var(--text-secondary)]">
                              {item.label}
                            </span>
                            <span className="block text-[13px] sm:text-sm text-[var(--text-primary)] mt-0.5 leading-snug">
                              {item.prompt}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {onNavigate ? (
                    <div className="flex xl:hidden items-center justify-center flex-wrap gap-2 pt-1">
                      <Button
                        variant="soft"
                        size="sm"
                        onClick={() => onNavigate('pantry')}
                      >
                        <Package className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>My Pantry</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => onNavigate('recipes')}
                      >
                        <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Explore Recipes</span>
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <>
                  {messages.map((msg) => (
                    <AiMessageBubble
                      key={msg.id}
                      message={msg}
                      onRetry={
                        msg.role === 'user' && msg.status === 'error'
                          ? handleRetry
                          : undefined
                      }
                    />
                  ))}
                </>
              )}
            </div>
          </div>

          {/* Composer + session safety note */}
          <div className="space-y-2 shrink-0">
            <AiComposer
              value={draft}
              onChange={setDraft}
              onSubmit={handleSubmit}
              isLoading={isSending}
            />
            <p className="text-[11px] text-[var(--text-muted)] text-center leading-relaxed px-2">
              Conversations stay in memory for this session only and are never
              saved in browser storage. Always verify allergen labels, food
              freshness, and safe cooking temperatures.
            </p>
          </div>
        </div>

        {/* Desktop right-hand kitchen context & shortcuts sidebar */}
        <aside
          aria-label="Kitchen context and shortcuts"
          className="hidden xl:block space-y-4 sticky top-[88px] xl:max-h-[calc(100vh-112px)] xl:overflow-y-auto xl:pr-1 xl:pb-2"
        >
          <AiContextControls
            value={contextOptions}
            onChange={setContextOptions}
            disabled={isSending}
            defaultExpanded={true}
          />

          {onNavigate ? (
            <div className="surface-card rounded-2xl p-4 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Quick shortcuts
              </p>
              <div className="space-y-2">
                <Button
                  variant="soft"
                  size="md"
                  onClick={() => onNavigate('pantry')}
                  className="w-full justify-start"
                >
                  <Package className="w-4 h-4" aria-hidden="true" />
                  <span>My Pantry</span>
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => onNavigate('recipes')}
                  className="w-full justify-start"
                >
                  <BookOpen className="w-4 h-4" aria-hidden="true" />
                  <span>Explore Recipes</span>
                </Button>
              </div>
              <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                Adding stocked ingredients helps PantryAI validate more recipe
                matches against your dietary preferences and allergies.
              </p>
            </div>
          ) : null}
        </aside>
      </div>
    </section>
  )
}
