import { useCallback, useEffect, useState } from 'react'
import { track } from './analytics'
import { useAllIssues } from './hooks/useAllIssues'
import { IssueBoard } from './components/IssueBoard'
import { SettingsScreen } from './components/SettingsScreen'
import { loadWorkspaces, onRememberedChange } from './workspaces'

// Tab sentinels: the combined board and the settings page (others are org ids).
const ALL_TAB = 'all'
const SETTINGS_TAB = 'settings'

// `connectError` is why a "Connect with Linear" the user just came back from failed.
export function App({ connectError }: { connectError: string | null }) {
  const [workspaces, setWorkspaces] = useState(loadWorkspaces)
  const [activeTab, setActiveTab] = useState<string>(connectError ? SETTINGS_TAB : ALL_TAB)
  const reloadWorkspaces = useCallback(() => setWorkspaces(loadWorkspaces()), [])

  useEffect(() => onRememberedChange(reloadWorkspaces), [reloadWorkspaces])

  // If the selected workspace tab vanished (e.g. disconnected), fall back to All.
  useEffect(() => {
    if (
      activeTab !== ALL_TAB &&
      activeTab !== SETTINGS_TAB &&
      !workspaces.some((w) => w.organization.id === activeTab)
    ) {
      setActiveTab(ALL_TAB)
    }
  }, [workspaces, activeTab])

  const { issues, loading, errors, lastRefreshed, refresh } = useAllIssues(workspaces)
  const manualRefresh = useCallback(() => {
    track('board-refreshed', { workspaces: workspaces.length })
    refresh()
  }, [refresh, workspaces.length])

  const active = workspaces.find((w) => w.organization.id === activeTab) ?? null
  const boardIssues = activeTab === ALL_TAB ? issues : issues.filter((i) => i.workspaceId === activeTab)
  const boardErrors =
    activeTab === ALL_TAB || !active ? errors : errors.filter((e) => e.startsWith(`${active.organization.name}:`))
  // No workspaces yet → settings doubles as onboarding.
  const showSettings = activeTab === SETTINGS_TAB || workspaces.length === 0

  return (
    <div className="app">
      <div className="topbar">
        <a className="brand" href="/">
          <span className="brand-badge" />
          MultiBoard
        </a>

        <div className="ws-tabs">
          {workspaces.length > 0 && (
            <button
              className={`ws-tab ${activeTab === ALL_TAB ? 'active' : ''}`}
              onClick={() => {
                track('board-tab-selected', { tab: 'all' })
                setActiveTab(ALL_TAB)
              }}
              title="All active issues across every workspace"
            >
              <span className="ws-logo" />
              All Issues
            </button>
          )}
          {workspaces.map((w) => (
            <button
              key={w.organization.id}
              className={`ws-tab ${w.organization.id === activeTab ? 'active' : ''}`}
              onClick={() => {
                track('board-tab-selected', { tab: 'workspace' })
                setActiveTab(w.organization.id)
              }}
              title="Click to view"
            >
              {w.organization.logoUrl ? (
                <img className="ws-logo" src={w.organization.logoUrl} alt="" />
              ) : (
                <span className="ws-logo" />
              )}
              {w.organization.name}
            </button>
          ))}
        </div>

        <button
          className={`btn btn-ghost ${showSettings ? 'active' : ''}`}
          onClick={() => {
            track('settings-opened')
            setActiveTab(SETTINGS_TAB)
          }}
        >
          Settings
        </button>
      </div>

      {showSettings ? (
        <SettingsScreen workspaces={workspaces} onChanged={reloadWorkspaces} initialError={connectError} />
      ) : (
        <IssueBoard
          title={active ? active.organization.name : 'All workspaces · active issues'}
          issues={boardIssues}
          loading={loading}
          errors={boardErrors}
          lastRefreshed={lastRefreshed}
          onRefresh={manualRefresh}
          showWorkspace={!active}
        />
      )}
    </div>
  )
}
