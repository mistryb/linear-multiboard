// ---- Linear API shapes (only the fields this app reads) ----

export interface Organization {
  id: string
  name: string
  urlKey: string
  logoUrl: string | null
}

export type StateType =
  | 'triage'
  | 'backlog'
  | 'unstarted'
  | 'started'
  | 'completed'
  | 'canceled'

export interface User {
  id: string
  name: string
  email: string | null
  avatarUrl: string | null
}

export interface Label {
  id: string
  name: string
  color: string
}

export interface Issue {
  id: string
  identifier: string
  title: string
  priority: number
  priorityLabel: string
  url: string
  updatedAt: string
  stateId: string
  assignee: User | null
  labels: Label[]
}

export interface ActiveIssue extends Issue {
  stateType: StateType
  stateName: string
  teamKey: string
  teamName: string
}

// An issue as shown on a board: the raw issue, its state type (for grouping into
// columns), and which workspace it came from. Every board — the combined one and
// each per-workspace one — is a view over a single BoardIssue[] fetched once.
export interface BoardIssue extends ActiveIssue {
  workspaceId: string
  workspaceName: string
  workspaceLogoUrl: string | null
}

// A Linear workspace the user connected. Lives only in their browser (see workspaces.ts).
// It has either an API key or OAuth tokens.
export interface Workspace {
  label: string | null
  apiKey?: string
  tokens?: OAuthTokens
  organization: Organization
}

export interface OAuthTokens {
  accessToken: string
  refreshToken: string
  expiresAt: number
}
