import api from './axios'

function cleanQueryParams(params = {}) {
  const cleaned = {}
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') {
      continue
    }
    cleaned[key] = typeof value === 'boolean' ? String(value) : value
  }
  return cleaned
}

export async function listRecipes(params = {}) {
  const response = await api.get('/recipes', {
    params: cleanQueryParams(params),
  })
  return response.data
}

export async function searchRecipes(params = {}) {
  const response = await api.get('/recipes/search', {
    params: cleanQueryParams(params),
  })
  return response.data
}

export async function getRecipeById(id) {
  const response = await api.get(`/recipes/${id}`)
  return response.data
}

export async function getRecipeAvailability(id) {
  const response = await api.get(`/recipes/${id}/availability`)
  return response.data
}

export async function getRecommendedRecipes(params = {}) {
  const response = await api.get('/recipes/recommend', {
    params: cleanQueryParams(params),
  })
  return response.data
}
