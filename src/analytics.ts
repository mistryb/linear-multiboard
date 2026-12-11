// Thin wrapper around Umami's custom events. The tracker script is loaded from
// the HTML <head> and only records on the hosted domain, so on self-hosted
// installs (or with an ad blocker) window.umami is missing and this is a no-op.
// Never pass personal data (emails, API keys, workspace names) as event data.

type EventData = Record<string, string | number | boolean>

declare global {
  interface Window {
    umami?: { track: (event: string, data?: EventData) => void }
  }
}

export function track(event: string, data?: EventData): void {
  try {
    window.umami?.track(event, data)
  } catch {
    // Analytics must never break the app.
  }
}
