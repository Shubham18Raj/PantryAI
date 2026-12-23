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

function normalizeCommentPayload(comment) {
  if (comment === undefined) {
    return undefined
  }
  if (comment === null) {
    return null
  }
  const trimmed = String(comment).trim()
  return trimmed.length === 0 ? null : trimmed
}

export async function listRecipeReviews(recipeId, params = {}) {
  const response = await api.get(`/reviews/recipe/${recipeId}`, {
    params: cleanQueryParams(params),
  })
  return response.data
}

export async function getMyReview(recipeId) {
  const response = await api.get(`/reviews/recipe/${recipeId}/me`)
  return response.data
}

export async function createReview(recipeId, data = {}) {
  const normalizedComment = normalizeCommentPayload(data.comment)
  const payload = {
    rating: data.rating,
    ...(normalizedComment !== undefined ? { comment: normalizedComment } : {}),
  }
  const response = await api.post(`/reviews/recipe/${recipeId}`, payload)
  return response.data
}

export async function updateReview(reviewId, data = {}) {
  const payload = {}
  if (data.rating !== undefined) {
    payload.rating = data.rating
  }
  if (data.comment !== undefined) {
    payload.comment = normalizeCommentPayload(data.comment)
  }
  const response = await api.patch(`/reviews/${reviewId}`, payload)
  return response.data
}

export async function deleteReview(reviewId) {
  const response = await api.delete(`/reviews/${reviewId}`)
  return response.data
}
