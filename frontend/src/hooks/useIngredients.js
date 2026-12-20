import { useQuery } from '@tanstack/react-query'
import {
  getIngredientById,
  listIngredients,
  searchIngredients,
} from '../api/ingredientApi'

const INGREDIENT_STALE_TIME = 10 * 60 * 1000 // 10 minutes
const INGREDIENT_SEARCH_STALE_TIME = 5 * 60 * 1000 // 5 minutes

export const ingredientKeys = {
  all: ['ingredients'],
  lists: () => [...ingredientKeys.all, 'list'],
  list: (params = {}) => [...ingredientKeys.lists(), params],
  searches: () => [...ingredientKeys.all, 'search'],
  search: (query, params = {}) => [...ingredientKeys.searches(), query, params],
  details: () => [...ingredientKeys.all, 'detail'],
  detail: (id) => [...ingredientKeys.details(), id],
}

export function useIngredients(params = {}, options = {}) {
  return useQuery({
    queryKey: ingredientKeys.list(params),
    queryFn: () => listIngredients(params),
    staleTime: INGREDIENT_STALE_TIME,
    ...options,
  })
}

export function useIngredientSearch(query, params = {}, options = {}) {
  const trimmedQuery = typeof query === 'string' ? query.trim() : ''

  return useQuery({
    queryKey: ingredientKeys.search(trimmedQuery, params),
    queryFn: () => searchIngredients({ ...params, q: trimmedQuery }),
    staleTime: INGREDIENT_SEARCH_STALE_TIME,
    ...options,
    enabled: Boolean(trimmedQuery) && (options.enabled ?? true),
  })
}

export function useIngredientDetail(id, options = {}) {
  return useQuery({
    queryKey: ingredientKeys.detail(id),
    queryFn: () => getIngredientById(id),
    staleTime: INGREDIENT_STALE_TIME,
    ...options,
    enabled: Boolean(id) && (options.enabled ?? true),
  })
}
