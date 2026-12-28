import type { OAuthTokens } from './types'

// "Connect with Linear": OAuth with PKCE, which needs no client secret, so the
// whole flow runs in the browser. Linear sends the user back to /app with a
// one-time code that only this tab can exchange for tokens.
// https://linear.app/developers/oauth-2-0-authentication
const TOKEN_URL = 'https://api.linear.app/oauth/token'
const PENDING_KEY = 'multiboard.oauth'

// Set at build time. It's public, but the OAuth app only accepts its own
// redirect URLs, so copies hosted elsewhere need their own (or just use keys).
const CLIENT_ID = import.meta.env.VITE_LINEAR_CLIENT_ID?.trim()

// PKCE hashing needs a secure context (https, or localhost).
export const oauthEnabled = !!CLIENT_ID && window.isSecureContext

const redirectUri = () => `${window.location.origin}/app`

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

const randomString = () => base64url(crypto.getRandomValues(new Uint8Array(32)))

/** Send the user to Linear to pick a workspace and approve read-only access. */
export async function startOAuth(): Promise<void> {
  const pending = { state: randomString(), verifier: randomString() }
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pending.verifier))
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending))
  } catch {
    throw new Error('Your browser is blocking storage for this site. Allow it and try again.')
  }
  const query = new URLSearchParams({
    client_id: CLIENT_ID!,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: 'read',
    state: pending.state,
    code_challenge: base64url(new Uint8Array(hash)),
    code_challenge_method: 'S256',
    // Always show the consent screen, so the user can pick another workspace.
    prompt: 'consent',
  })
  window.location.assign(`https://linear.app/oauth/authorize?${query}`)
}

function takePending(): { state: string; verifier: string } | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY)
    sessionStorage.removeItem(PENDING_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

/**
 * If Linear just sent the user back, exchange the code for tokens. Returns null
 * on a normal page load. Call it once, before rendering: codes are single-use.
 */
export async function finishOAuth(): Promise<OAuthTokens | null> {
  const params = new URLSearchParams(window.location.search)
  const code = params.get('code')
  const error = params.get('error')
  if (!code && !error) return null

  window.history.replaceState(null, '', window.location.pathname)
  const pending = takePending()
  if (!pending || pending.state !== params.get('state')) {
    throw new Error('That sign-in link has expired. Connect with Linear again.')
  }
  if (error === 'access_denied') throw new Error('Linear access wasn’t approved, so nothing was connected.')
  if (!code) throw new Error(`Linear couldn’t complete the connection: ${params.get('error_description') ?? error}`)

  return requestTokens(
    { grant_type: 'authorization_code', code, redirect_uri: redirectUri(), code_verifier: pending.verifier },
    'Linear didn’t accept that sign-in. Try connecting again.',
  )
}

export function refreshTokens(refreshToken: string): Promise<OAuthTokens> {
  return requestTokens(
    { grant_type: 'refresh_token', refresh_token: refreshToken },
    'Access has expired or was revoked. Connect this workspace again in Settings.',
  )
}

async function requestTokens(body: Record<string, string>, rejected: string): Promise<OAuthTokens> {
  let res: Response
  try {
    res = await fetch(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({ client_id: CLIENT_ID ?? '', ...body }),
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    throw new Error('Couldn’t reach Linear. Check your connection (or ad blocker) and try again.')
  }
  if (res.status === 400 || res.status === 401) throw new Error(rejected)
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
  }
  if (!res.ok || !json.access_token || !json.refresh_token) {
    throw new Error('Linear is having trouble right now. Try again in a moment.')
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: Date.now() + (json.expires_in ?? 0) * 1000,
  }
}
