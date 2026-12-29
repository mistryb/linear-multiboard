import type { Definition } from './definition'

// What this app shows on its portfolio MCP server. This file and its test, tests/app.test.ts, are the
// app's own. Everything else in this folder is copied from a shared template: don't edit it here.
//
// The app has no accounts and no database, and the browser talks to Linear directly, so this server has
// no numbers and no records to give. It says so, instead of answering 0. Don't start storing or counting
// anything to fill this in.

const NO_ACCOUNTS = 'The app has no accounts.'

export const definition: Definition = {
  app: {
    key: 'linear-multiboard',
    name: 'Linear MultiBoard',
    url: 'https://linearmultiboard.com',
    description: 'Shows all your Linear workspaces as Kanban boards on one screen. Runs in the browser, read-only.',
  },

  // People come here to look at their board, so this says best whether the app is of use to them.
  keyMetric: 'boards_opened',

  metrics: [
    {
      key: 'users_total',
      name: 'Users',
      definition: NO_ACCOUNTS,
      unit: 'count',
      aggregation: 'snapshot',
      unavailable: 'not_applicable',
      message: NO_ACCOUNTS,
    },
    {
      key: 'users_new',
      name: 'New users',
      definition: NO_ACCOUNTS,
      unit: 'count',
      aggregation: 'sum',
      unavailable: 'not_applicable',
      message: NO_ACCOUNTS,
    },
    {
      key: 'users_active',
      name: 'Active users',
      definition: NO_ACCOUNTS,
      unit: 'count',
      aggregation: 'distinct',
      unavailable: 'not_applicable',
      message: NO_ACCOUNTS,
    },
    {
      key: 'revenue',
      name: 'Revenue',
      definition: 'The app is free. Nothing is sold.',
      unit: 'money',
      aggregation: 'sum',
      unavailable: 'not_applicable',
      message: 'The app is free. Nothing is sold.',
    },
    {
      key: 'boards_opened',
      name: 'Boards opened',
      definition: 'Times the board page (/app) was opened in the period. This server does not count it. For the hosted site it is the page views of /app in web analytics.',
      unit: 'count',
      aggregation: 'sum',
      unavailable: 'not_tracked',
      message: 'This server does not count page views. For the hosted site, see the page views of /app in web analytics.',
    },
  ],

  records: [],
}
