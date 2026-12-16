// Reports sign-ups to Umami, which shows them next to this site's traffic.
//
// GET /api/umami/signups?start_at=<ISO 8601>&end_at=<ISO 8601>&bucket=hour|day
// with Authorization: Bearer <UMAMI_SIGNUPS_TOKEN>.
//
// A sign-up is a row in `users`, timed by its created_at: an account is created
// the first time someone completes a magic-link sign-in. Users are hard-deleted,
// so there is nothing to exclude.
//
// Answers with counts only, never who signed up:
// { "version": 1, "total": 1520, "signups": [{ "t": "2026-12-01T14:00:00Z", "n": 3 }] }
//
// Added by the umami-signups-endpoint skill; the contract is in its references/contract.md.
import { Hono } from 'hono'
import { timingSafeEqual } from 'node:crypto'
import { sql } from './db'

const MAX_DAYS = 3660

function isAuthorized(header: string | undefined): boolean {
  const expected = process.env.UMAMI_SIGNUPS_TOKEN?.trim() ?? ''
  const given = (header ?? '').replace(/^Bearer\s+/i, '')
  if (!expected || given.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected))
}

export const umamiRoutes = new Hono()

umamiRoutes.get('/signups', async (c) => {
  if (!isAuthorized(c.req.header('authorization'))) {
    return c.json({ message: 'Unauthorized.' }, 401)
  }

  const start = new Date(c.req.query('start_at') ?? '')
  const end = new Date(c.req.query('end_at') ?? '')
  const bucket = c.req.query('bucket') ?? 'hour'

  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    end <= start ||
    (bucket !== 'hour' && bucket !== 'day') ||
    (end.getTime() - start.getTime()) / 86_400_000 > MAX_DAYS
  ) {
    return c.json({ message: 'Invalid start_at, end_at or bucket.' }, 422)
  }

  const [[{ total }], rows] = await Promise.all([
    sql<{ total: number }[]>`SELECT count(*)::int AS total FROM users WHERE created_at <= ${end}`,
    sql<{ t: string; n: number }[]>`
      SELECT to_char(date_trunc(${bucket}, created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:00:00"Z"') AS t,
             count(*)::int AS n
      FROM users
      WHERE created_at >= ${start} AND created_at <= ${end}
      GROUP BY 1
      ORDER BY 1`,
  ])

  return c.json({
    version: 1,
    total,
    signups: rows.map(({ t, n }) => ({ t, n })),
  })
})

