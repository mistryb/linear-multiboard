import type { ActiveIssue, Organization, StateType } from './types'

// Thin GraphQL client. Runs in the browser and talks to Linear directly (their
// CORS policy allows it), so API keys never pass through our server.
const GRAPHQL_URL = 'https://api.linear.app/graphql'

// `authorization` is the header value: a raw personal API key (NO "Bearer "
// prefix), or "Bearer <token>" for OAuth.
async function gql<T>(authorization: string, query: string, variables?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(GRAPHQL_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: authorization,
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    throw new Error('Couldn’t reach Linear. Check your connection (or ad blocker) and try again.')
  }

  if (res.status === 401) {
    throw new Error(
      authorization.startsWith('Bearer ')
        ? 'Access was revoked. Connect this workspace again in Settings.'
        : 'This API key is invalid or has been revoked.',
    )
  }
  const json = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message: string }[] }
  if (json.errors?.length) {
    throw new Error(json.errors.map((e) => e.message).join('; '))
  }
  if (!json.data) throw new Error('Empty response from Linear API.')
  return json.data
}

/** Fetch the organization a key or token belongs to (used to name each workspace). */
export async function fetchOrganization(authorization: string): Promise<Organization> {
  const data = await gql<{ organization: Organization }>(
    authorization,
    `query { organization { id name urlKey logoUrl } }`,
  )
  return data.organization
}

interface RawIssue {
  id: string
  identifier: string
  title: string
  priority: number
  priorityLabel: string
  url: string
  updatedAt: string
  state: { id: string } | null
  assignee: { id: string; name: string; email: string | null; avatarUrl: string | null } | null
  labels: { nodes: { id: string; name: string; color: string }[] }
}

// Only these state types show on a board — this drops Done (completed) and
// Canceled (which is also the type Linear gives "Duplicate").
const ACTIVE_STATE_TYPES = ['triage', 'backlog', 'unstarted', 'started']

interface RawActiveIssue extends Omit<RawIssue, 'state'> {
  state: { id: string; name: string; type: StateType } | null
  team: { key: string; name: string } | null
}

/**
 * Every active (non-done, non-canceled, non-duplicate) issue across the whole
 * workspace — every team's issues, in one query (the top-level `issues`
 * connection isn't scoped to a team). Each board is a client-side view over
 * this. The state-type filter runs server-side; `first`/`labels` stay modest to
 * keep the query under Linear's complexity limit. Most-recently-updated first.
 */
export async function fetchActiveIssues(authorization: string): Promise<ActiveIssue[]> {
  const data = await gql<{ issues: { nodes: RawActiveIssue[] } }>(
    authorization,
    `query ActiveIssues($types: [String!]!) {
      issues(
        first: 200
        orderBy: updatedAt
        filter: { state: { type: { in: $types } } }
      ) {
        nodes {
          id
          identifier
          title
          priority
          priorityLabel
          url
          updatedAt
          state { id name type }
          team { key name }
          assignee { id name email avatarUrl }
          labels(first: 10) { nodes { id name color } }
        }
      }
    }`,
    { types: ACTIVE_STATE_TYPES },
  )

  return data.issues.nodes
    // Belt-and-suspenders: exclude any workspace that names a "Duplicate" state
    // with a non-canceled type, which the server filter wouldn't catch.
    .filter((n) => n.state && n.state.name.toLowerCase() !== 'duplicate')
    .map((n) => ({
      id: n.id,
      identifier: n.identifier,
      title: n.title,
      priority: n.priority,
      priorityLabel: n.priorityLabel,
      url: n.url,
      updatedAt: n.updatedAt,
      stateId: n.state?.id ?? '',
      stateType: n.state?.type ?? 'backlog',
      stateName: n.state?.name ?? '',
      teamKey: n.team?.key ?? '',
      teamName: n.team?.name ?? '',
      assignee: n.assignee,
      labels: n.labels.nodes,
    }))
}
