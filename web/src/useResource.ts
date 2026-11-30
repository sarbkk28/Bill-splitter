import { useCallback, useEffect, useState } from 'react'
import { ApiError } from './api'

export type Resource<T> =
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | { status: 'success'; data: T; refreshing: boolean }

type State<T> = Resource<T> & { key: string }

/**
 * Loads data on mount and whenever `key` changes. `reload()` fetches again but keeps showing
 * the old data while it does, so the page does not flash back to a spinner after every action.
 * A response that arrives after the key changed or the component unmounted is thrown away.
 */
export function useResource<T>(
  key: string,
  load: (signal: AbortSignal) => Promise<T>,
): [Resource<T>, () => void] {
  const [state, setState] = useState<State<T>>({ status: 'loading', key })
  const [version, setVersion] = useState(0)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `load` is a new function every render; `key` says what it loads and `version` asks for a reload.
  useEffect(() => {
    const controller = new AbortController()
    // Same key with data already on screen: keep it and mark it as refreshing.
    setState((previous) =>
      previous.status === 'success' && previous.key === key
        ? { ...previous, refreshing: true }
        : { status: 'loading', key },
    )
    load(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) {
          setState({ status: 'success', data, refreshing: false, key })
        }
      },
      (error: unknown) => {
        if (controller.signal.aborted) return
        const message = error instanceof ApiError ? error.message : 'Something went wrong.'
        setState({ status: 'error', error: message, key })
      },
    )
    return () => controller.abort()
  }, [key, version])

  const reload = useCallback(() => setVersion((v) => v + 1), [])
  // Until the effect for a new key runs, do not show data that belongs to the old key.
  return [state.key === key ? state : { status: 'loading' }, reload]
}
