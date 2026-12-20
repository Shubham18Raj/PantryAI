import api from './axios'

function cleanQueryParams(params = {}) {
  const cleaned = {}
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') {
      continue
    }
    cleaned[key] = value
  }
  return cleaned
}

export async function listMealPlans(params = {}) {
  const response = await api.get('/meal-plans', {
    params: cleanQueryParams(params),
  })
  return response.data
}

export async function createMealPlan(data) {
  const response = await api.post('/meal-plans', {
    name: data.name,
    startDate: data.startDate,
    endDate: data.endDate,
  })
  return response.data
}

export async function updateMealPlan(id, data) {
  const payload = {}
  if (data.name !== undefined) payload.name = data.name
  if (data.startDate !== undefined) payload.startDate = data.startDate
  if (data.endDate !== undefined) payload.endDate = data.endDate
  const response = await api.patch(`/meal-plans/${id}`, payload)
  return response.data
}

export async function deleteMealPlan(id) {
  const response = await api.delete(`/meal-plans/${id}`)
  return response.data
}

export async function getMealPlanById(id) {
  const response = await api.get(`/meal-plans/${id}`)
  return response.data
}

export async function addMealToPlan(planId, data) {
  const payload = {
    date: data.date,
    mealType: data.mealType,
    recipeId: data.recipeId,
  }
  if (data.servings !== undefined && data.servings !== null) {
    payload.servings = data.servings
  }
  if (data.notes !== undefined) {
    payload.notes = data.notes
  }
  const response = await api.post(`/meal-plans/${planId}/meals`, payload)
  return response.data
}

export async function updateMealInPlan(planId, mealId, data) {
  const payload = {}
  if (data.date !== undefined) payload.date = data.date
  if (data.mealType !== undefined) payload.mealType = data.mealType
  if (data.servings !== undefined) payload.servings = data.servings
  if (data.status !== undefined) payload.status = data.status
  if (data.notes !== undefined) payload.notes = data.notes
  const response = await api.patch(`/meal-plans/${planId}/meals/${mealId}`, payload)
  return response.data
}

export async function deleteMealFromPlan(planId, mealId) {
  const response = await api.delete(`/meal-plans/${planId}/meals/${mealId}`)
  return response.data
}

export async function getShoppingList(planId, { includeOptional = false } = {}) {
  const response = await api.get(`/meal-plans/${planId}/shopping-list`, {
    params: { includeOptional: String(Boolean(includeOptional)) },
  })
  return response.data
}
