import { fetchOrganization } from './linear'
import { refreshTokens } from './oauth'
import type { OAuthTokens, Workspace } from './types'

// Connected workspaces, with their API keys or OAuth tokens, are stored only in
// this browser: in sessionStorage by default (gone when the tab closes), or in
// localStorage if the user ticks "Remember". Nothing is ever sent to our server.
const STORAGE_KEY = 'multiboard.workspaces'

function read(storage: () => Storage): Workspace[] | null {
  try {
    const raw = storage().getItem(STORAGE_KEY)
    const list: unknown = raw === null ? null : JSON.parse(raw)
    return Array.isArray(list) ? (list as Workspace[]) : null
  } catch {
    return null // storage blocked or corrupted
  }
}

const readSession = () => read(() => sessionStorage)
const readLocal = () => read(() => localStorage)

/** Whether keys are kept on this device after the tab closes. */
export function isRemembered(): boolean {
  return readLocal() !== null
}

export function loadWorkspaces(): Workspace[] {
  // Another tab may have turned "Remember" on while this one still had its own
  // session-only keys, so merge the two.
  const remembered = readLocal() ?? []
  const ids = new Set(remembered.map((w) => w.organization.id))
  return [...remembered, ...(readSession() ?? []).filter((w) => !ids.has(w.organization.id))]
}

function save(list: Workspace[], remember: boolean): void {
  try {
    const [to, from] = remember ? [localStorage, sessionStorage] : [sessionStorage, localStorage]
    to.setItem(STORAGE_KEY, JSON.stringify(list))
    from.removeItem(STORAGE_KEY)
  } catch {
    throw new Error('Your browser is blocking storage for this site, so workspaces can’t be connected. Allow it and try again.')
  }
}

export function setRemembered(remember: boolean): void {
  save(loadWorkspaces(), remember)
}

/** Verify a key against Linear, then keep it in this browser. */
export async function connectWorkspace(apiKey: string, label = ''): Promise<void> {
  apiKey = apiKey.trim()
  if (!/^lin_api_\w+$/.test(apiKey)) {
    throw new Error('That doesn’t look like a Linear personal API key (they start with lin_api_).')
  }
  const organization = await fetchOrganization(apiKey)
  put({ label: label.trim() || null, apiKey, organization })
}

/** Keep the workspace an OAuth sign-in gave access to. */
export async function connectWithTokens(tokens: OAuthTokens): Promise<void> {
  const organization = await fetchOrganization(`Bearer ${tokens.accessToken}`)
  const label = loadWorkspaces().find((w) => w.organization.id === organization.id)?.label ?? null
  put({ label, tokens, organization })
}

// Connecting an already-connected workspace replaces its old key or tokens.
function put(workspace: Workspace): void {
  const list = loadWorkspaces()
  const existing = list.findIndex((w) => w.organization.id === workspace.organization.id)
  if (existing === -1) list.push(workspace)
  else list[existing] = workspace
  save(list, isRemembered())
}

/**
 * The Authorization header value for a workspace, renewing its OAuth token first
 * if it's about to expire. Reads storage rather than taking the caller's copy,
 * and holds a lock, because another tab may have just renewed the same token.
 */
export async function authorizationFor(organizationId: string): Promise<string> {
  const current = () => {
    const workspace = loadWorkspaces().find((w) => w.organization.id === organizationId)
    if (!workspace) throw new Error('This workspace is no longer connected.')
    return workspace
  }
  const fresh = (tokens: OAuthTokens) => tokens.expiresAt > Date.now() + 60_000

  const { apiKey, tokens } = current()
  if (!tokens) return apiKey ?? ''
  if (fresh(tokens)) return `Bearer ${tokens.accessToken}`

  return navigator.locks.request(`${STORAGE_KEY}.${organizationId}`, async () => {
    const latest = current()
    if (!latest.tokens) return latest.apiKey ?? ''
    if (fresh(latest.tokens)) return `Bearer ${latest.tokens.accessToken}`
    const renewed = await refreshTokens(latest.tokens.refreshToken)
    // Unless it was disconnected while we waited.
    if (loadWorkspaces().some((w) => w.organization.id === organizationId)) put({ ...latest, tokens: renewed })
    return `Bearer ${renewed.accessToken}`
  })
}

export function removeWorkspace(organizationId: string): void {
  save(
    loadWorkspaces().filter((w) => w.organization.id !== organizationId),
    isRemembered(),
  )
}

export function forgetAll(): void {
  save([], false)
}

/** Runs `callback` when another tab changes the remembered workspaces. */
export function onRememberedChange(callback: () => void): () => void {
  const listener = (e: StorageEvent) => {
    if (e.storageArea === localStorage && (e.key === STORAGE_KEY || e.key === null)) callback()
  }
  window.addEventListener('storage', listener)
  return () => window.removeEventListener('storage', listener)
}
