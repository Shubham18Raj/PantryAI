import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { setAccessToken, clearAccessToken } from '../api/axios'
import {
  getMe as getMeApi,
  logout as logoutApi,
  refresh as refreshApi,
} from '../api/authApi'
import { AuthContext } from './useAuth'

// Single-flight promise prevents React StrictMode double-mounts from firing two
// concurrent POST /auth/refresh calls with the same rotating HttpOnly cookie.
let activeRestorePromise = null

function restoreSessionOnce() {
  if (!activeRestorePromise) {
    activeRestorePromise = (async () => {
      const refreshPayload = await refreshApi()
      const token = refreshPayload?.data?.accessToken
      if (!token) {
        throw new Error('Missing access token from refresh response')
      }
      setAccessToken(token)
      const mePayload = await getMeApi()
      return mePayload?.data?.user || null
    })().finally(() => {
      activeRestorePromise = null
    })
  }
  return activeRestorePromise
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const authVersionRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    const startVersion = authVersionRef.current

    const runRestore = async () => {
      try {
        const restoredUser = await restoreSessionOnce()
        if (cancelled || authVersionRef.current !== startVersion) {
          return
        }
        setUser(restoredUser)
      } catch {
        if (cancelled || authVersionRef.current !== startVersion) {
          return
        }
        clearAccessToken()
        setUser(null)
      } finally {
        if (!cancelled && authVersionRef.current === startVersion) {
          setIsLoading(false)
        }
      }
    }

    runRestore()

    return () => {
      cancelled = true
    }
  }, [])

  const login = useCallback(({ user: nextUser, accessToken }) => {
    authVersionRef.current += 1
    setAccessToken(accessToken)
    setUser(nextUser)
    setIsLoading(false)
  }, [])

  const logout = useCallback(async () => {
    authVersionRef.current += 1
    setIsLoggingOut(true)

    try {
      await logoutApi()
      return { ok: true }
    } catch (error) {
      return { ok: false, error }
    } finally {
      // Always clear local auth state even if the network/API logout fails
      clearAccessToken()
      setUser(null)
      setIsLoading(false)
      setIsLoggingOut(false)
    }
  }, [])

  const value = useMemo(
    () => ({
      user,
      isLoading,
      isLoggingOut,
      isAuthenticated: Boolean(user),
      login,
      logout,
      setUser,
      setIsLoading,
    }),
    [user, isLoading, isLoggingOut, login, logout],
  )

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  )
}
