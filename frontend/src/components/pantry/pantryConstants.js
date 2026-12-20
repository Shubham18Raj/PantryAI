export const INGREDIENT_CATEGORIES = [
  { value: 'vegetable', label: 'Vegetable' },
  { value: 'fruit', label: 'Fruit' },
  { value: 'grain', label: 'Grain' },
  { value: 'legume', label: 'Legume' },
  { value: 'dairy', label: 'Dairy' },
  { value: 'protein', label: 'Protein' },
  { value: 'spice', label: 'Spice' },
  { value: 'oil', label: 'Oil' },
  { value: 'condiment', label: 'Condiment' },
  { value: 'herb', label: 'Herb' },
  { value: 'other', label: 'Other' },
]

export const EXPIRY_STATUS_OPTIONS = [
  { value: 'expired', label: 'Expired' },
  { value: 'expiring_soon', label: 'Expiring soon' },
  { value: 'fresh', label: 'Fresh' },
  { value: 'no_expiry', label: 'No expiry' },
]

export const PANTRY_SORT_OPTIONS = [
  { value: 'updated', label: 'Recently updated' },
  { value: 'expiry', label: 'Earliest expiry' },
  { value: 'name', label: 'Name (A–Z)' },
]

const CATEGORY_LABELS = Object.fromEntries(
  INGREDIENT_CATEGORIES.map((item) => [item.value, item.label]),
)

export function formatCategoryLabel(category) {
  if (!category) return 'Other'
  return CATEGORY_LABELS[category] || category.charAt(0).toUpperCase() + category.slice(1)
}

export function formatQuantity(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0'
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, '')
}

export function toDateInputValue(isoDate) {
  if (!isoDate || typeof isoDate !== 'string') return ''
  return isoDate.slice(0, 10)
}

export function formatExpiryDate(isoDate) {
  if (!isoDate) return 'No expiry date'
  const datePart = String(isoDate).slice(0, 10)
  const parts = datePart.split('-').map(Number)
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return datePart
  }
  const utcDate = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]))
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(utcDate)
}

export function getExpiryRelativeLabel(item) {
  if (item.expiryStatus === 'no_expiry' || item.daysRemaining === null) {
    return 'No expiry'
  }
  if (item.daysRemaining < 0) {
    const abs = Math.abs(item.daysRemaining)
    return abs === 1 ? 'Expired 1 day ago' : `Expired ${abs} days ago`
  }
  if (item.daysRemaining === 0) {
    return 'Expires today'
  }
  if (item.daysRemaining === 1) {
    return 'Expires tomorrow'
  }
  return `In ${item.daysRemaining} days`
}

const KNOWN_ERROR_MESSAGES = {
  DUPLICATE_PANTRY_ITEM:
    'This ingredient is already in your pantry. Edit the existing item to update its quantity.',
  INVALID_UNIT:
    'The selected unit is not supported for this ingredient. Choose one of its supported units.',
  LOW_STOCK_THRESHOLD_REQUIRED:
    'When changing the unit, please confirm a low-stock threshold (or leave it blank to clear it).',
  PANTRY_UPDATE_CONFLICT:
    'This item was updated concurrently. Please refresh and try your edit again.',
  INGREDIENT_NOT_FOUND:
    'The selected ingredient could not be found in the catalog.',
  PANTRY_ITEM_NOT_FOUND:
    'This pantry item no longer exists. The list will refresh.',
}

export function getPantryErrorMessage(
  error,
  fallback = 'Something went wrong. Please try again.',
) {
  const code = error?.response?.data?.code
  if (code && KNOWN_ERROR_MESSAGES[code]) {
    return KNOWN_ERROR_MESSAGES[code]
  }
  const fieldErrors = error?.response?.data?.errors
  if (Array.isArray(fieldErrors) && fieldErrors.length > 0 && fieldErrors[0]?.message) {
    return fieldErrors[0].message
  }
  const apiMessage = error?.response?.data?.message
  if (typeof apiMessage === 'string' && apiMessage.trim().length > 0) {
    return apiMessage
  }
  if (!error?.response) {
    return 'Unable to reach the server. Please check your connection and try again.'
  }
  return fallback
}
