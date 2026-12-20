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

export async function listIngredients(params = {}) {
  const response = await api.get('/ingredients', {
    params: cleanQueryParams(params),
  })
  return response.data
}

export async function searchIngredients(params = {}) {
  const response = await api.get('/ingredients/search', {
    params: cleanQueryParams(params),
  })
  return response.data
}

export async function getIngredientById(id) {
  const response = await api.get(`/ingredients/${id}`)
  return response.data
}
