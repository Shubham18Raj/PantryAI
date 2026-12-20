import { useQuery } from '@tanstack/react-query'
import {
  getRecipeAvailability,
  getRecipeById,
  getRecommendedRecipes,
  listRecipes,
  searchRecipes,
} from '../api/recipeApi'

export const recipeKeys = {
  all: ['recipes'],
  lists: () => [...recipeKeys.all, 'list'],
  list: (params = {}) => [...recipeKeys.lists(), params],
  searches: () => [...recipeKeys.all, 'search'],
  search: (query, params = {}) => [...recipeKeys.searches(), query, params],
  details: () => [...recipeKeys.all, 'detail'],
  detail: (id) => [...recipeKeys.details(), id],
  availabilities: () => [...recipeKeys.all, 'availability'],
  availability: (id) => [...recipeKeys.availabilities(), id],
  recommendations: () => [...recipeKeys.all, 'recommend'],
  recommendation: (params = {}) => [...recipeKeys.recommendations(), params],
}

export function useRecipes(params = {}, options = {}) {
  return useQuery({
    queryKey: recipeKeys.list(params),
    queryFn: () => listRecipes(params),
    staleTime: 2 * 60 * 1000,
    ...options,
  })
}

export function useRecipeSearch(query, params = {}, options = {}) {
  const trimmedQuery = typeof query === 'string' ? query.trim() : ''

  return useQuery({
    queryKey: recipeKeys.search(trimmedQuery, params),
    queryFn: () => searchRecipes({ ...params, q: trimmedQuery }),
    staleTime: 60 * 1000,
    ...options,
    enabled: Boolean(trimmedQuery) && (options.enabled ?? true),
  })
}

export function useRecipeDetail(id, options = {}) {
  return useQuery({
    queryKey: recipeKeys.detail(id),
    queryFn: () => getRecipeById(id),
    staleTime: 5 * 60 * 1000,
    ...options,
    enabled: Boolean(id) && (options.enabled ?? true),
  })
}

export function useRecipeAvailability(id, options = {}) {
  return useQuery({
    queryKey: recipeKeys.availability(id),
    queryFn: () => getRecipeAvailability(id),
    staleTime: 30 * 1000,
    ...options,
    enabled: Boolean(id) && (options.enabled ?? true),
  })
}

export function useRecommendedRecipes(params = {}, options = {}) {
  return useQuery({
    queryKey: recipeKeys.recommendation(params),
    queryFn: () => getRecommendedRecipes(params),
    staleTime: 60 * 1000,
    ...options,
  })
}
