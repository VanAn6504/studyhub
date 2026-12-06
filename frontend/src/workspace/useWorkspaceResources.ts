import { useCallback, useEffect, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { ApiError, errorMessage, listAll } from '../api'

// Requests are owned by a resource, not by the currently displayed workspace tab.
// Cleanup prevents a response from an obsolete scope/refresh replacing current data.
export function useWorkspaceCollection<T>(
  path: string | null,
  revision: number,
  onExpired: () => void,
) {
  const [collection, setCollection] = useState<{ path: string | null; items: T[] }>({
    path,
    items: [],
  })
  const setData = useCallback<Dispatch<SetStateAction<T[]>>>(
    (value) => {
      setCollection((current) => ({
        path,
        items:
          typeof value === 'function' ? value(current.path === path ? current.items : []) : value,
      }))
    },
    [path],
  )
  const [loading, setLoading] = useState(!!path)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let stopped = false
    if (!path) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    listAll<T>(path)
      .then((value) => {
        if (!stopped) setData(value)
      })
      .catch((failure) => {
        if (stopped) return
        setError(errorMessage(failure))
        if (failure instanceof ApiError && failure.status === 401) onExpired()
      })
      .finally(() => {
        if (!stopped) setLoading(false)
      })
    return () => {
      stopped = true
    }
  }, [path, revision, retry, onExpired, setData])
  return {
    data: collection.path === path ? collection.items : [],
    setData,
    loading,
    error,
    retry: () => setRetry((value) => value + 1),
  }
}
