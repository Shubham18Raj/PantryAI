export const DEFAULT_AI_CONTEXT = Object.freeze({
  useKitchenContext: true,
  includePantry: true,
  includePreferences: true,
  includeRecipes: true,
  includeMealPlan: true,
  expiringSoonDays: 7,
})

export const AI_REQUEST_LIMITS = Object.freeze({
  MIN_MESSAGE_LENGTH: 1,
  MAX_MESSAGE_LENGTH: 1500,
  MAX_HISTORY_MESSAGES: 12,
  MAX_HISTORY_MESSAGE_LENGTH: 2000,
  MAX_HISTORY_TOTAL_CHARS: 8000,
  MAX_HISTORY_MESSAGES_WITH_CONTEXT: 8,
  MAX_HISTORY_TOTAL_CHARS_WITH_CONTEXT: 3000,
  MIN_EXPIRING_SOON_DAYS: 1,
  MAX_EXPIRING_SOON_DAYS: 30,
})

export const AI_GENERATION_MODES = Object.freeze({
  LLM: 'llm',
  DETERMINISTIC_FALLBACK: 'deterministic_fallback',
})

export const SUGGESTED_AI_PROMPTS = Object.freeze([
  Object.freeze({
    id: 'pantry-cook-now',
    category: 'pantry',
    label: 'Cook with my pantry',
    prompt: 'What can I cook with my ingredients?',
  }),
  Object.freeze({
    id: 'pantry-expiring-soon',
    category: 'pantry',
    label: 'Expiring soon',
    prompt: 'Which ingredients are expiring soon?',
  }),
  Object.freeze({
    id: 'pantry-suggest-meal',
    category: 'pantry',
    label: 'Suggest a meal',
    prompt: 'Suggest a meal using my pantry.',
  }),
  Object.freeze({
    id: 'pantry-plan-meals',
    category: 'pantry',
    label: 'Plan meals',
    prompt: 'Help me plan meals with my available ingredients.',
  }),
  Object.freeze({
    id: 'general-boil-potatoes',
    category: 'general',
    label: 'Boil potatoes',
    prompt: 'How do I boil potatoes?',
  }),
  Object.freeze({
    id: 'general-roasting-baking',
    category: 'general',
    label: 'Roasting vs. baking',
    prompt: 'Explain the difference between roasting and baking.',
  }),
  Object.freeze({
    id: 'general-saute-vegetables',
    category: 'general',
    label: 'Sauté vegetables',
    prompt: 'What are the best ways to sauté vegetables?',
  }),
  Object.freeze({
    id: 'general-cooking-techniques',
    category: 'general',
    label: 'Cooking techniques',
    prompt: 'Explain common cooking techniques.',
  }),
])

const ELIGIBLE_HISTORY_ROLES = new Set(['user', 'assistant'])
const ELIGIBLE_HISTORY_STATUSES = new Set(['sent', 'completed'])

function isEligibleHistoryMessage(entry) {
  if (!entry || typeof entry !== 'object') {
    return false
  }
  if (entry.isCurrent === true) {
    return false
  }
  if (!ELIGIBLE_HISTORY_ROLES.has(entry.role)) {
    return false
  }
  if (
    entry.status !== undefined &&
    !ELIGIBLE_HISTORY_STATUSES.has(entry.status)
  ) {
    return false
  }
  if (typeof entry.content !== 'string') {
    return false
  }
  const trimmed = entry.content.trim()
  if (
    trimmed.length < AI_REQUEST_LIMITS.MIN_MESSAGE_LENGTH ||
    trimmed.length > AI_REQUEST_LIMITS.MAX_HISTORY_MESSAGE_LENGTH
  ) {
    return false
  }
  return true
}

/**
 * Builds a backend-valid `conversationHistory` payload from UI messages without
 * mutating inputs. Callers should pass only prior turns (or mark the active turn
 * with `isCurrent: true` / `status: 'pending'`).
 */
export function buildConversationHistoryPayload(
  messages,
  contextOptions = DEFAULT_AI_CONTEXT,
) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return []
  }

  const useKitchenContext = contextOptions?.useKitchenContext !== false
  const maxMessages = useKitchenContext
    ? AI_REQUEST_LIMITS.MAX_HISTORY_MESSAGES_WITH_CONTEXT
    : AI_REQUEST_LIMITS.MAX_HISTORY_MESSAGES
  const maxTotalChars = useKitchenContext
    ? AI_REQUEST_LIMITS.MAX_HISTORY_TOTAL_CHARS_WITH_CONTEXT
    : AI_REQUEST_LIMITS.MAX_HISTORY_TOTAL_CHARS

  const selectedReversed = []
  let totalChars = 0

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (selectedReversed.length >= maxMessages) {
      break
    }

    const entry = messages[i]
    if (!isEligibleHistoryMessage(entry)) {
      continue
    }

    const content = entry.content.trim()
    if (totalChars + content.length > maxTotalChars) {
      break
    }

    selectedReversed.push({
      role: entry.role,
      content,
    })
    totalChars += content.length
  }

  return selectedReversed.reverse()
}

const KNOWN_AI_ERROR_MESSAGES = Object.freeze({
  AI_DISABLED:
    'The AI cooking assistant is currently disabled.',
  OLLAMA_UNAVAILABLE:
    'The local AI service is currently unavailable. Please check that Ollama is running and try again.',
  MODEL_NOT_FOUND:
    'The configured AI model is not installed on the local AI service.',
  AI_TIMEOUT:
    'The AI assistant took too long to respond. Please try again.',
  AI_GENERATION_FAILED:
    'The AI assistant could not generate a response right now. Please try again.',
  AI_CONTEXT_TOO_LARGE:
    'Your kitchen context is too large for this request. Try disabling one or more context sections and try again.',
  RATE_LIMIT_EXCEEDED:
    'You have reached the AI request limit (20 messages per 15 minutes). Please wait a moment and try again.',
  INVALID_AI_REQUEST:
    'Your message could not be sent due to invalid input. Please review your message and try again.',
  ACCESS_TOKEN_EXPIRED:
    'Your session has expired. Please sign in again to continue.',
  AUTHENTICATION_REQUIRED:
    'Please sign in to use the AI cooking assistant.',
})

const STATUS_FALLBACK_MESSAGES = Object.freeze({
  401: KNOWN_AI_ERROR_MESSAGES.AUTHENTICATION_REQUIRED,
  413: KNOWN_AI_ERROR_MESSAGES.AI_CONTEXT_TOO_LARGE,
  429: KNOWN_AI_ERROR_MESSAGES.RATE_LIMIT_EXCEEDED,
  504: KNOWN_AI_ERROR_MESSAGES.AI_TIMEOUT,
})

const MAX_SAFE_VALIDATION_MESSAGE_LENGTH = 200

export function getAiErrorMessage(
  error,
  fallback = 'Something went wrong while contacting the AI assistant. Please try again.',
) {
  const response = error?.response
  const data = response?.data
  const code = typeof data?.code === 'string' ? data.code : null

  if (code === 'INVALID_AI_REQUEST') {
    const fieldErrors = data?.errors
    if (
      Array.isArray(fieldErrors) &&
      typeof fieldErrors[0]?.message === 'string'
    ) {
      const safeDetail = fieldErrors[0].message.trim()
      if (
        safeDetail.length > 0 &&
        safeDetail.length <= MAX_SAFE_VALIDATION_MESSAGE_LENGTH
      ) {
        return safeDetail
      }
    }
    return KNOWN_AI_ERROR_MESSAGES.INVALID_AI_REQUEST
  }

  if (code && Object.hasOwn(KNOWN_AI_ERROR_MESSAGES, code)) {
    return KNOWN_AI_ERROR_MESSAGES[code]
  }

  if (!response) {
    return 'Unable to reach the server. Please check your connection and try again.'
  }

  const status = response.status
  if (typeof status === 'number' && Object.hasOwn(STATUS_FALLBACK_MESSAGES, status)) {
    return STATUS_FALLBACK_MESSAGES[status]
  }

  return fallback
}
