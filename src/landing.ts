import { track } from './analytics'
import type { Workspace } from './types'
import { connectWorkspace, isRemembered, loadWorkspaces, setRemembered } from './workspaces'

// The key form in the marketing page's hero (index.html). It verifies each key
// with Linear and keeps it in this browser, where the board at /app picks it up.

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const form = $<HTMLFormElement>('connect-form')
const keyInput = $<HTMLInputElement>('connect-key')
const submit = $<HTMLButtonElement>('connect-submit')
const remember = $<HTMLInputElement>('connect-remember')
const error = $('connect-error')
const list = $<HTMLUListElement>('connect-list')
const openBoard = $<HTMLAnchorElement>('connect-open')

function item({ organization, apiKey }: Workspace): HTMLLIElement {
  const li = document.createElement('li')
  const name = document.createElement('strong')
  name.textContent = organization.name
  const hint = document.createElement('span')
  hint.textContent = `key …${apiKey.slice(-4)}`
  li.append(name, hint)
  return li
}

function render() {
  const workspaces = loadWorkspaces()
  const connected = workspaces.length > 0
  list.replaceChildren(...workspaces.map(item))
  list.hidden = openBoard.hidden = !connected
  // Once a workspace is connected, opening the board is the main action.
  submit.textContent = connected ? 'Add workspace' : 'Connect workspace'
  submit.classList.toggle('btn-primary', !connected)
  remember.checked = isRemembered()
}

function showError(err: unknown) {
  error.textContent = err ? (err as Error).message : ''
  error.hidden = !err
}

form.addEventListener('submit', async (e) => {
  e.preventDefault()
  showError(null)
  submit.disabled = true
  submit.textContent = 'Connecting…'
  try {
    await connectWorkspace(keyInput.value)
    track('workspace-connected', { location: 'landing' })
    keyInput.value = ''
  } catch (err) {
    track('workspace-connect-failed', { location: 'landing' })
    showError(err)
  } finally {
    submit.disabled = false
    render()
  }
})

remember.addEventListener('change', () => {
  showError(null)
  try {
    setRemembered(remember.checked)
  } catch (err) {
    showError(err)
  }
  render()
})

// Also runs when the page is restored by the back button.
window.addEventListener('pageshow', render)
render()
