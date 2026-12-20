import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  addMealToPlan,
  createMealPlan,
  deleteMealFromPlan,
  deleteMealPlan,
  getMealPlanById,
  getShoppingList,
  listMealPlans,
  updateMealInPlan,
  updateMealPlan,
} from '../api/mealPlanApi'

export const mealPlanKeys = {
  all: ['meal-plans'],
  lists: () => [...mealPlanKeys.all, 'list'],
  list: (params = {}) => [...mealPlanKeys.lists(), params],
  details: () => [...mealPlanKeys.all, 'detail'],
  detail: (id) => [...mealPlanKeys.details(), id],
  shoppingLists: () => [...mealPlanKeys.all, 'shopping-list'],
  shoppingList: (id, includeOptional = false) => [
    ...mealPlanKeys.shoppingLists(),
    id,
    { includeOptional: Boolean(includeOptional) },
  ],
}

export function useMealPlans(params = {}, options = {}) {
  return useQuery({
    queryKey: mealPlanKeys.list(params),
    queryFn: () => listMealPlans(params),
    staleTime: 30 * 1000,
    ...options,
  })
}

export function useMealPlanDetail(id, options = {}) {
  return useQuery({
    queryKey: mealPlanKeys.detail(id),
    queryFn: () => getMealPlanById(id),
    staleTime: 30 * 1000,
    ...options,
    enabled: Boolean(id) && (options.enabled ?? true),
  })
}

export function useShoppingList(
  planId,
  { includeOptional = false } = {},
  options = {},
) {
  return useQuery({
    queryKey: mealPlanKeys.shoppingList(planId, includeOptional),
    queryFn: () => getShoppingList(planId, { includeOptional }),
    staleTime: 15 * 1000,
    ...options,
    enabled: Boolean(planId) && (options.enabled ?? true),
  })
}

function invalidatePlanAndShopping(queryClient, planId) {
  const tasks = [
    queryClient.invalidateQueries({ queryKey: mealPlanKeys.lists() }),
    queryClient.invalidateQueries({ queryKey: mealPlanKeys.shoppingLists() }),
  ]
  if (planId) {
    tasks.push(
      queryClient.invalidateQueries({ queryKey: mealPlanKeys.detail(planId) }),
    )
  }
  return Promise.all(tasks)
}

export function useCreateMealPlan(options = {}) {
  const queryClient = useQueryClient()
  const { onSuccess, ...restOptions } = options
  return useMutation({
    mutationFn: (data) => createMealPlan(data),
    onSuccess: async (result, variables, context) => {
      await queryClient.invalidateQueries({ queryKey: mealPlanKeys.lists() })
      if (onSuccess) onSuccess(result, variables, context)
    },
    ...restOptions,
  })
}

export function useUpdateMealPlan(options = {}) {
  const queryClient = useQueryClient()
  const { onSuccess, ...restOptions } = options
  return useMutation({
    mutationFn: ({ id, data }) => updateMealPlan(id, data),
    onSuccess: async (result, variables, context) => {
      await invalidatePlanAndShopping(queryClient, variables?.id)
      if (onSuccess) onSuccess(result, variables, context)
    },
    ...restOptions,
  })
}

export function useDeleteMealPlan(options = {}) {
  const queryClient = useQueryClient()
  const { onSuccess, ...restOptions } = options
  return useMutation({
    mutationFn: (id) => deleteMealPlan(id),
    onSuccess: async (result, id, context) => {
      if (id) {
        queryClient.removeQueries({ queryKey: mealPlanKeys.detail(id) })
      }
      await invalidatePlanAndShopping(queryClient, null)
      if (onSuccess) onSuccess(result, id, context)
    },
    ...restOptions,
  })
}

export function useAddMealToPlan(options = {}) {
  const queryClient = useQueryClient()
  const { onSuccess, ...restOptions } = options
  return useMutation({
    mutationFn: ({ planId, data }) => addMealToPlan(planId, data),
    onSuccess: async (result, variables, context) => {
      await invalidatePlanAndShopping(queryClient, variables?.planId)
      if (onSuccess) onSuccess(result, variables, context)
    },
    ...restOptions,
  })
}

export function useUpdateMealInPlan(options = {}) {
  const queryClient = useQueryClient()
  const { onSuccess, ...restOptions } = options
  return useMutation({
    mutationFn: ({ planId, mealId, data }) =>
      updateMealInPlan(planId, mealId, data),
    onSuccess: async (result, variables, context) => {
      await invalidatePlanAndShopping(queryClient, variables?.planId)
      if (onSuccess) onSuccess(result, variables, context)
    },
    ...restOptions,
  })
}

export function useDeleteMealFromPlan(options = {}) {
  const queryClient = useQueryClient()
  const { onSuccess, ...restOptions } = options
  return useMutation({
    mutationFn: ({ planId, mealId }) => deleteMealFromPlan(planId, mealId),
    onSuccess: async (result, variables, context) => {
      await invalidatePlanAndShopping(queryClient, variables?.planId)
      if (onSuccess) onSuccess(result, variables, context)
    },
    ...restOptions,
  })
}
