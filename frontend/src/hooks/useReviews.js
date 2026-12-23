import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createReview,
  deleteReview,
  getMyReview,
  listRecipeReviews,
  updateReview,
} from '../api/reviewApi'

export const REVIEW_MAX_COMMENT_LENGTH = 1000

export const REVIEW_SORT_OPTIONS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'highest', label: 'Highest rated' },
  { value: 'lowest', label: 'Lowest rated' },
]

export const reviewKeys = {
  all: ['reviews'],
  recipes: () => [...reviewKeys.all, 'recipe'],
  recipe: (recipeId) => [...reviewKeys.recipes(), recipeId],
  lists: (recipeId) => [...reviewKeys.recipe(recipeId), 'list'],
  list: (recipeId, params = {}) => [...reviewKeys.lists(recipeId), params],
  mine: (recipeId) => [...reviewKeys.recipe(recipeId), 'me'],
}

const KNOWN_REVIEW_ERROR_MESSAGES = {
  REVIEW_ALREADY_EXISTS:
    'You have already reviewed this recipe. You can edit your existing review instead.',
  REVIEW_NOT_FOUND:
    'This review could not be found or you do not have permission to modify it.',
  RECIPE_NOT_FOUND:
    'This recipe is no longer available for reviews.',
  RATE_LIMIT_EXCEEDED:
    'Too many review requests right now. Please wait a moment and try again.',
}

export function getReviewErrorMessage(
  error,
  fallback = 'Something went wrong while processing your review.',
) {
  const code = error?.response?.data?.code
  if (code && KNOWN_REVIEW_ERROR_MESSAGES[code]) {
    return KNOWN_REVIEW_ERROR_MESSAGES[code]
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

export function useRecipeReviews(recipeId, params = {}, options = {}) {
  return useQuery({
    queryKey: reviewKeys.list(recipeId, params),
    queryFn: () => listRecipeReviews(recipeId, params),
    staleTime: 30 * 1000,
    ...options,
    enabled: Boolean(recipeId) && (options.enabled ?? true),
  })
}

export function useMyReview(recipeId, options = {}) {
  return useQuery({
    queryKey: reviewKeys.mine(recipeId),
    queryFn: () => getMyReview(recipeId),
    staleTime: 30 * 1000,
    ...options,
    enabled: Boolean(recipeId) && (options.enabled ?? true),
  })
}

function invalidateRecipeReviewQueries(queryClient, recipeId) {
  if (!recipeId) {
    return queryClient.invalidateQueries({ queryKey: reviewKeys.all })
  }
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: reviewKeys.lists(recipeId) }),
    queryClient.invalidateQueries({ queryKey: reviewKeys.mine(recipeId) }),
  ])
}

export function useCreateReview(options = {}) {
  const queryClient = useQueryClient()
  const { onSuccess, ...restOptions } = options

  return useMutation({
    mutationFn: ({ recipeId, data }) => createReview(recipeId, data),
    onSuccess: async (result, variables, context) => {
      await invalidateRecipeReviewQueries(queryClient, variables?.recipeId)
      if (onSuccess) onSuccess(result, variables, context)
    },
    ...restOptions,
  })
}

export function useUpdateReview(options = {}) {
  const queryClient = useQueryClient()
  const { onSuccess, ...restOptions } = options

  return useMutation({
    mutationFn: ({ reviewId, data }) => updateReview(reviewId, data),
    onSuccess: async (result, variables, context) => {
      await invalidateRecipeReviewQueries(queryClient, variables?.recipeId)
      if (onSuccess) onSuccess(result, variables, context)
    },
    ...restOptions,
  })
}

export function useDeleteReview(options = {}) {
  const queryClient = useQueryClient()
  const { onSuccess, ...restOptions } = options

  return useMutation({
    mutationFn: ({ reviewId }) => deleteReview(reviewId),
    onSuccess: async (result, variables, context) => {
      await invalidateRecipeReviewQueries(queryClient, variables?.recipeId)
      if (onSuccess) onSuccess(result, variables, context)
    },
    ...restOptions,
  })
}
