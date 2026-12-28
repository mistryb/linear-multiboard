import React from 'react'
import ReactDOM from 'react-dom/client'
import { track } from './analytics'
import { App } from './App'
import { finishOAuth } from './oauth'
import { connectWithTokens } from './workspaces'
import './styles.css'

const root = ReactDOM.createRoot(document.getElementById('root') as HTMLElement)

// Coming back from "Connect with Linear"? Finish connecting before showing the app.
async function connectFromOAuth(): Promise<string | null> {
  try {
    const tokens = await finishOAuth()
    if (!tokens) return null
    await connectWithTokens(tokens)
    track('workspace-connected', { location: 'oauth' })
    return null
  } catch (err) {
    track('workspace-connect-failed', { location: 'oauth' })
    return (err as Error).message
  }
}

root.render(
  <div className="connecting">
    <div className="spinner" />
  </div>,
)
void connectFromOAuth().then((connectError) =>
  root.render(
    <React.StrictMode>
      <App connectError={connectError} />
    </React.StrictMode>,
  ),
)
