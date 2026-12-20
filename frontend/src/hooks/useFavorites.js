import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  addFavorite,
  getFavoriteStatus,
  listFavorites,
  removeFavorite,
} from '../api/favoriteApi'

export const favoriteKeys = {
  all: ['favorites'],
  lists: () => [...favoriteKeys.all, 'list'],
  list: (params = {}) => [...favoriteKeys.lists(), params],
  statuses: () => [...favoriteKeys.all, 'status'],
  status: (recipeId) => [...favoriteKeys.statuses(), recipeId],
}

export function useFavorites(params = {}, options = {}) {
  return useQuery({
    queryKey: favoriteKeys.list(params),
    queryFn: () => listFavorites(params),
    staleTime: 30 * 1000,
    ...options,
  })
}

export function useFavoriteStatus(recipeId, options = {}) {
  return useQuery({
    queryKey: favoriteKeys.status(recipeId),
    queryFn: () => getFavoriteStatus(recipeId),
    staleTime: 30 * 1000,
    ...options,
    enabled: Boolean(recipeId) && (options.enabled ?? true),
  })
}

export function useAddFavorite(options = {}) {
  const queryClient = useQueryClient()
  const { onSuccess, ...restOptions } = options

  return useMutation({
    mutationFn: (recipeId) => addFavorite(recipeId),
    onSuccess: async (result, recipeId, context) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: favoriteKeys.lists() }),
        queryClient.invalidateQueries({
          queryKey: favoriteKeys.status(recipeId),
        }),
      ])
      if (onSuccess) onSuccess(result, recipeId, context)
    },
    ...restOptions,
  })
}

export function useRemoveFavorite(options = {}) {
  const queryClient = useQueryClient()
  const { onSuccess, ...restOptions } = options

  return useMutation({
    mutationFn: (recipeId) => removeFavorite(recipeId),
    onSuccess: async (result, recipeId, context) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: favoriteKeys.lists() }),
        queryClient.invalidateQueries({
          queryKey: favoriteKeys.status(recipeId),
        }),
      ])
      if (onSuccess) onSuccess(result, recipeId, context)
    },
    ...restOptions,
  })
}
