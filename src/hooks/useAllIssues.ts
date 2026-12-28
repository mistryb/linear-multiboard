import { useCallback, useEffect, useState } from 'react'
import { fetchActiveIssues } from '../linear'
import type { BoardIssue, Workspace } from '../types'
import { authorizationFor } from '../workspaces'

export interface AllIssues {
  issues: BoardIssue[]
  loading: boolean
  errors: string[]
  lastRefreshed: number | null
  refresh: () => void
}

/**
 * Loads every active issue across all workspaces ONCE and holds it in memory.
 * Both the combined board and the per-workspace boards are pure client-side
 * filters over this single dataset — switching tabs never hits the API.
 */
export function useAllIssues(workspaces: Workspace[]): AllIssues {
  const [issues, setIssues] = useState<BoardIssue[]>([])
  const [loading, setLoading] = useState(true)
  const [errors, setErrors] = useState<string[]>([])
  const [lastRefreshed, setLastRefreshed] = useState<number | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    setErrors([])
    if (workspaces.length === 0) {
      setIssues([])
      setLoading(false)
      return
    }

    let alive = true
    setLoading(true)
    const load = async (w: Workspace) => fetchActiveIssues(await authorizationFor(w.organization.id))
    void Promise.allSettled(workspaces.map(load)).then((results) => {
      if (!alive) return
      const fresh: BoardIssue[] = []
      const failed: string[] = []
      results.forEach((result, i) => {
        const { id, name, logoUrl } = workspaces[i].organization
        if (result.status === 'rejected') {
          // One failing workspace doesn't sink the board; it's reported in `errors`.
          failed.push(`${name}: ${(result.reason as Error).message ?? result.reason}`)
          return
        }
        for (const issue of result.value) {
          fresh.push({ ...issue, workspaceId: id, workspaceName: name, workspaceLogoUrl: logoUrl })
        }
      })
      setErrors(failed)
      // If every workspace failed, keep what's on screen rather than blanking it.
      if (failed.length < workspaces.length) {
        setIssues(fresh)
        setLastRefreshed(Date.now())
      }
      setLoading(false)
    })

    return () => {
      alive = false
    }
  }, [workspaces, reloadKey])

  const refresh = useCallback(() => setReloadKey((k) => k + 1), [])
  return { issues, loading, errors, lastRefreshed, refresh }
}
