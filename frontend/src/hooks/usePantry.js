import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createPantryItem,
  deletePantryItem,
  getPantryItemById,
  listExpiringItems,
  listPantryItems,
  updatePantryItem,
} from '../api/pantryApi'

export const pantryKeys = {
  all: ['pantry'],
  lists: () => [...pantryKeys.all, 'list'],
  list: (params = {}) => [...pantryKeys.lists(), params],
  expiringLists: () => [...pantryKeys.all, 'expiring'],
  expiring: (params = {}) => [...pantryKeys.expiringLists(), params],
  details: () => [...pantryKeys.all, 'detail'],
  detail: (id) => [...pantryKeys.details(), id],
}

export function usePantryItems(params = {}, options = {}) {
  return useQuery({
    queryKey: pantryKeys.list(params),
    queryFn: () => listPantryItems(params),
    ...options,
  })
}

export function useExpiringPantryItems(params = {}, options = {}) {
  return useQuery({
    queryKey: pantryKeys.expiring(params),
    queryFn: () => listExpiringItems(params),
    ...options,
  })
}

export function usePantryItem(id, options = {}) {
  return useQuery({
    queryKey: pantryKeys.detail(id),
    queryFn: () => getPantryItemById(id),
    ...options,
    enabled: Boolean(id) && (options.enabled ?? true),
  })
}

export function useCreatePantryItem(options = {}) {
  const queryClient = useQueryClient()
  const { onSuccess, ...restOptions } = options

  return useMutation({
    mutationFn: (data) => createPantryItem(data),
    onSuccess: async (result, variables, context) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: pantryKeys.lists() }),
        queryClient.invalidateQueries({ queryKey: pantryKeys.expiringLists() }),
      ])
      if (onSuccess) {
        onSuccess(result, variables, context)
      }
    },
    ...restOptions,
  })
}

export function useUpdatePantryItem(options = {}) {
  const queryClient = useQueryClient()
  const { onSuccess, ...restOptions } = options

  return useMutation({
    mutationFn: ({ id, data }) => updatePantryItem(id, data),
    onSuccess: async (result, variables, context) => {
      const invalidations = [
        queryClient.invalidateQueries({ queryKey: pantryKeys.lists() }),
        queryClient.invalidateQueries({ queryKey: pantryKeys.expiringLists() }),
      ]
      if (variables?.id) {
        invalidations.push(
          queryClient.invalidateQueries({
            queryKey: pantryKeys.detail(variables.id),
          }),
        )
      }
      await Promise.all(invalidations)
      if (onSuccess) {
        onSuccess(result, variables, context)
      }
    },
    ...restOptions,
  })
}

export function useDeletePantryItem(options = {}) {
  const queryClient = useQueryClient()
  const { onSuccess, ...restOptions } = options

  return useMutation({
    mutationFn: (id) => deletePantryItem(id),
    onSuccess: async (result, id, context) => {
      if (id) {
        queryClient.removeQueries({ queryKey: pantryKeys.detail(id) })
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: pantryKeys.lists() }),
        queryClient.invalidateQueries({ queryKey: pantryKeys.expiringLists() }),
      ])
      if (onSuccess) {
        onSuccess(result, id, context)
      }
    },
    ...restOptions,
  })
}
