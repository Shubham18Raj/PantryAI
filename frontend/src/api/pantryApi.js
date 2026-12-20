import api from './axios'

function cleanQueryParams(params = {}) {
  const cleaned = {}
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') {
      continue
    }
    if (typeof value === 'boolean') {
      cleaned[key] = String(value)
    } else {
      cleaned[key] = value
    }
  }
  return cleaned
}

function normalizeExpiryDate(value) {
  if (value === undefined) {
    return undefined
  }
  if (value === null || value === '') {
    return null
  }
  return String(value).trim()
}

function buildCreatePayload(data = {}) {
  const payload = {
    ingredientId: data.ingredientId,
    quantity: data.quantity,
    unit: data.unit,
  }
  if (data.expiryDate !== undefined) {
    payload.expiryDate = normalizeExpiryDate(data.expiryDate)
  }
  if (data.lowStockThreshold !== undefined) {
    payload.lowStockThreshold = data.lowStockThreshold
  }
  if (data.notes !== undefined) {
    payload.notes = data.notes
  }
  return payload
}

function buildUpdatePayload(data = {}) {
  // Never include userId or immutable ingredientId in PATCH requests.
  const payload = {}
  if (data.quantity !== undefined) {
    payload.quantity = data.quantity
  }
  if (data.unit !== undefined) {
    payload.unit = data.unit
  }
  if (data.expiryDate !== undefined) {
    payload.expiryDate = normalizeExpiryDate(data.expiryDate)
  }
  if (data.lowStockThreshold !== undefined) {
    payload.lowStockThreshold = data.lowStockThreshold
  }
  if (data.notes !== undefined) {
    payload.notes = data.notes
  }
  return payload
}

export async function listPantryItems(params = {}) {
  const response = await api.get('/pantry', {
    params: cleanQueryParams(params),
  })
  return response.data
}

export async function listExpiringItems(params = {}) {
  const response = await api.get('/pantry/expiring', {
    params: cleanQueryParams(params),
  })
  return response.data
}

export async function getPantryItemById(id) {
  const response = await api.get(`/pantry/${id}`)
  return response.data
}

export async function createPantryItem(data) {
  const response = await api.post('/pantry', buildCreatePayload(data))
  return response.data
}

export async function updatePantryItem(id, data) {
  const response = await api.patch(`/pantry/${id}`, buildUpdatePayload(data))
  return response.data
}

export async function deletePantryItem(id) {
  const response = await api.delete(`/pantry/${id}`)
  return response.data
}
