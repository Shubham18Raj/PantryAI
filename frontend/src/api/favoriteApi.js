import api from './axios'

export async function listFavorites(params = {}) {
  const response = await api.get('/favorites', { params })
  return response.data
}

export async function getFavoriteStatus(recipeId) {
  const response = await api.get(`/favorites/${recipeId}`)
  return response.data
}

export async function addFavorite(recipeId) {
  const response = await api.post(`/favorites/${recipeId}`)
  return response.data
}

export async function removeFavorite(recipeId) {
  const response = await api.delete(`/favorites/${recipeId}`)
  return response.data
}
