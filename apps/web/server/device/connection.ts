import { observe, type start } from './node.js'

type Wallet = Awaited<ReturnType<typeof start>>
type State = 'checking' | 'offline' | 'connected'

export function connect(wallet: Wallet, notify: (state: State) => void) {
  let socket: WebSocket | undefined
  let generation = 0
  let delay = 1000
  let timer: number | undefined
  let deadline: number | undefined
  let checking = false
  let challenge = ''

  function lost() {
    generation++
    challenge = ''
    clearTimeout(timer)
    clearTimeout(deadline)
    checking = false
    const previous = socket
    socket = undefined
    previous?.close()
    notify('offline')
    if (document.hidden || !navigator.onLine) return
    timer = window.setTimeout(resume, delay)
    delay = Math.min(delay * 2, 15_000)
  }

  async function receive(ws: WebSocket, data: string) {
    if (data.startsWith('check:')) {
      if (data !== challenge) return
      challenge = ''
      await wallet.verifyPeer()
      if (ws !== socket) return
      clearTimeout(deadline)
      checking = false
      delay = 1000
      notify('connected')
      timer = window.setTimeout(() => probe(ws, false), 15_000)
      return
    }
    const { id, method, params } = JSON.parse(data)
    let reply: object
    try {
      reply = { id, result: await observe(wallet.node, method, params) }
    } catch {
      reply = { id, error: true }
    }
    if (ws === socket && ws.readyState === WebSocket.OPEN)
      ws.send(JSON.stringify(reply, (_, value) => value === undefined ? null : value))
  }

  function probe(ws: WebSocket, wake: boolean) {
    if (ws !== socket || challenge) return
    if (ws.readyState !== WebSocket.OPEN) return lost()
    clearTimeout(timer)
    clearTimeout(deadline)
    checking = true
    if (wake) notify('checking')
    deadline = window.setTimeout(lost, 10_000)
    challenge = `check:${crypto.randomUUID()}`
    ws.send(challenge)
  }

  async function open(attempt: number) {
    if (attempt > 0) await wallet.renew()
    if (attempt !== generation) return
    const ws = new WebSocket(`wss://${location.host}/control`)
    socket = ws
    ws.onopen = () => probe(ws, true)
    ws.onclose = () => { if (ws === socket) lost() }
    ws.onmessage = event => {
      if (ws === socket) receive(ws, event.data).catch(() => { if (ws === socket) lost() })
    }
  }

  function resume() {
    if (checking || !navigator.onLine) return
    if (socket) return probe(socket, true)
    clearTimeout(timer)
    checking = true
    notify('checking')
    deadline = window.setTimeout(lost, 15_000)
    const attempt = generation
    open(attempt).catch(() => { if (attempt === generation) lost() })
  }

  window.addEventListener('offline', lost)
  window.addEventListener('online', resume)
  window.addEventListener('pageshow', e => { if (e.persisted) resume() })
  document.addEventListener('visibilitychange', () => { if (!document.hidden) resume() })
  if (navigator.onLine) resume()
  else lost()
  return resume
}
