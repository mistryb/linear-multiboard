import { fetchOrganization } from './linear'
import type { Workspace } from './types'

// Connected workspaces, API keys included, are stored only in this browser:
// in sessionStorage by default (gone when the tab closes), or in localStorage
// if the user ticks "Remember". Nothing is ever sent to our server.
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
    throw new Error('Your browser is blocking storage for this site, so the key can’t be kept. Allow it and try again.')
  }
}

export function setRemembered(remember: boolean): void {
  save(loadWorkspaces(), remember)
}

/** Verify a key against Linear, then keep it in this browser. */
export async function connectWorkspace(apiKey: string, label = ''): Promise<Workspace> {
  apiKey = apiKey.trim()
  if (!/^lin_api_\w+$/.test(apiKey)) {
    throw new Error('That doesn’t look like a Linear personal API key (they start with lin_api_).')
  }
  const organization = await fetchOrganization(apiKey)
  const workspace: Workspace = { label: label.trim() || null, apiKey, organization }

  // Re-adding a key for an already-connected workspace replaces the old key.
  const list = loadWorkspaces()
  const existing = list.findIndex((w) => w.organization.id === organization.id)
  if (existing === -1) list.push(workspace)
  else list[existing] = workspace
  save(list, isRemembered())
  return workspace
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
