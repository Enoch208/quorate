import { start, ensure, hasVault, post } from './node.js'
import { connect } from './connection.js'
import { review, channel } from './review.js'

function field(key: string) {
  const item = document.getElementById(key)
  ensure(item)
  return item
}
const write = (key: string, value: string) => { field(key).textContent = value }
function display(title: string, status: string) {
  write('title', title)
  write('status', status)
  for (const id of ['setup', 'open', 'approve', 'decline', 'details', 'retry', 'invite']) field(id).hidden = true
}

function action(key: string, run: () => Promise<void>) {
  field(key).hidden = false
  field(key).onclick = e => {
    if (e.isTrusted && !field(key).hidden) run().catch(failed)
  }
}

function failed() {
  display('Check your wallet', 'Reconnect in this browser. If you were pairing, reopen the private setup link. Keep your browser data and check the original payment before trying again.')
  write('state', 'Check connection')
  write('balance', '—')
  action('retry', async () => location.reload())
}

const fragment = () => {
  const hash = location.hash.slice(1)
  history.replaceState(null, '', '/')
  return hash
}
const initial = fragment()
const pairing = initial.startsWith('pair=') ? initial.slice(5) : undefined
const idle = 'Keep this tab open for payments. After requesting a refund, bring this tab to the front. Check your game receipt to see when the money arrives.'
const format = (n: bigint) => `${String(n / 100000000n)}.${String(n % 100000000n / 1000000n).padStart(2, '0')}`
async function launch() {
  display('Connecting…', 'Checking the venue and your Fiber identity.')
  const wallet = await start(pairing)
  const { node, venue, pubkey, phoneOrigin } = wallet
  let reading = false
  let online = false
  let generation = 0
  let queued = pairing ? '' : initial
  write('public', pubkey)
  field('info').hidden = false
  let busy = false
  let funded = false
  let invite: string | null = null
  let last = ''
  function remember(game: string) {
    ensure(/^[0-9a-f]{48}$/.test(game))
    sessionStorage.setItem('reviewed-game', game)
  }
  function showInvite(originalOnly = false) {
    const game = sessionStorage.getItem('reviewed-game')
    if (game) ensure(/^[0-9a-f]{48}$/.test(game))
    const destination = game && phoneOrigin ? `${phoneOrigin}/dashboard/testnet/${game}` : !game && !originalOnly && invite
    if (!destination) return
    const url = new URL(destination)
    field('invite').setAttribute('href', url.href)
    write('invite', game ? 'Return to your game' : 'Open practice invitation')
    field('invite').hidden = false
  }
  async function refresh() {
    if (reading || !online) return
    const version = generation
    reading = true
    try {
      const c = await channel(node, venue)
      if (!online || version !== generation) return
      const ready = c?.enabled && c.state.state_name === 'ChannelReady'
      const pending = Boolean(c || localStorage.getItem('opening'))
      if (!busy && ((!ready && !pending && !funded) || (ready && !invite && !sessionStorage.getItem('reviewed-game')))) {
        const stage = await post<{funded: boolean; invite: string | null}>('/setup', {})
        if (!online || version !== generation) return
        funded = stage.funded
        if (stage.invite && !invite) {
          const destination = new URL(stage.invite)
          ensure(destination.origin === phoneOrigin && stage.invite === destination.origin + destination.pathname &&
            /^\/dashboard\/testnet\/[a-f0-9]{48}$/.test(destination.pathname))
          invite = destination.href
          last = ''
        }
      }
      const state = ready ? 'Ready' : pending ? 'Confirming' : funded ? 'Funded' : 'Awaiting funds'
      write('state', state)
      write('balance', online && ready ? `${format(BigInt(c.local_balance) - BigInt(c.offered_tlc_balance))} test CKB` : '—')
      if (busy) return
      if (ready && queued) {
        last = state
        const link = queued
        queued = ''
        present(link).catch(failed)
        return
      }
      if (state === last) return
      last = state
      if (ready) {
        display('Wallet connected', idle)
        showInvite()
        return
      }
      if (!c && localStorage.getItem('opening') === 'pending')
        return display('Check channel status', 'The opening request has no confirmed result. Keep this tab open and ask the operator to check the original request.')
      if (pending) return display('Opening channel', 'Keep this page open while the venue accepts the channel and the testnet confirms it.')
      if (!funded) return display('Waiting for funding', 'The operator must approve your one-time grant of 400 test CKB. Keep this tab open until the transfer confirms.')
      display('Ready to open a channel', 'Lock 300 test CKB in a private channel with the venue. You’ll have 200 available and 100 in reserve. Network fees apply.')
      action('open', async () => {
        busy = true
        display('Opening channel', 'Waiting for your wallet.')
        const attempt = generation
        ensure(online && !localStorage.getItem('opening'))
        ensure(!await channel(node, venue) && online && generation === attempt)
        localStorage.setItem('opening', 'pending')
        const result = await node.openChannel({ pubkey: venue, public: false, funding_amount: '0x6fc23ac00' })
        ensure(/^0x[a-f0-9]{64}$/.test(result.temporary_channel_id))
        localStorage.setItem('opening', result.temporary_channel_id)
        busy = false
        last = ''
        await refresh()
      })
    } finally { reading = false }
  }
  function checkReceipt() {
    busy = false
    display('Check your receipt', 'The result is uncertain. Keep this wallet open and check the original game before making another request.')
    showInvite(true)
  }
  async function present(link: string) {
    busy = true
    sessionStorage.removeItem('reviewed-game')
    display('Checking invoice…', 'Confirming the amount, recipient and expiry on this device.')
    const offer = await review(node, venue, link, remember).catch(() => null)
    if (offer === null) return checkReceipt()
    if (!offer) {
      display('Already reviewed', 'Return to your game to see the payment status.')
      showInvite(true)
      busy = false
      return
    }
    const { request, act } = offer
    display(`${request.amount} test CKB`, request.late ? 'Approve a payment to the venue for this place.' :
      request.slot.reduction ? `The venue lowered the price to ${request.slot.total} test CKB. All ten players must join before collection.` :
      'Reserve this amount. The venue can collect it if the game goes ahead.')
    field('details').hidden = false
    const { inventory, startsAt, deadline } = request.slot
    const local = (iso: string) => new Date(iso).toLocaleString('en-GB', {
      timeZone: inventory?.timeZone, day: 'numeric', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
    })
    write('venue', [request.slot.venue, inventory?.resource, inventory?.practice && 'Practice'].filter(Boolean).join(' · '))
    write('slot', request.late ? local(startsAt) : `${local(startsAt)}. Join by ${local(deadline)}.`)
    write('limit', `${request.limit} test CKB`)
    write('approve', request.late ? 'Approve payment' : 'Approve reservation')
    const expires = Math.min(request.until, Date.parse(request.late ? request.slot.startsAt : request.slot.deadline))
    const expiry = window.setTimeout(() => {
      display('Request expired', 'Return to the original game to check your reservation.')
      showInvite(true)
      busy = false
    }, Math.max(0, expires - Date.now()))
    function choose(yes: boolean) {
      return async () => {
        window.clearTimeout(expiry)
        const attempt = generation
        display('Checking your decision…', 'Keep your wallet open.')
        try {
          ensure(online && Date.now() < expires)
          await act(yes, () => online && generation === attempt)
        } catch {
          return checkReceipt()
        }
        display(yes ? 'Submitted to Fiber' : 'Declined', yes ?
          'Keep this tab open. Your receipt will update once both wallets confirm the result.' : 'Return to your game to continue.')
        showInvite(true)
        busy = false
      }
    }
    action('approve', choose(true))
    action('decline', choose(false))
  }
  const inbox = new BroadcastChannel('quorate-review')
  function queue(link: string) {
    if (!link || busy || queued || link.startsWith('pair=')) return
    queued = link
    refresh().catch(failed)
  }
  inbox.onmessage = event => { if (typeof event.data === 'string') queue(event.data) }
  window.onhashchange = () => queue(fragment())
  const reconnect = connect(wallet, state => {
    online = state === 'connected'
    field('content').hidden = !online
    field('recovery').hidden = online
    if (online) return void refresh().catch(failed)
    generation++
    const offline = state === 'offline'
    write('state', offline ? 'Offline' : 'Checking')
    write('balance', '—')
    write('connection', offline ? 'Wallet offline' : 'Checking wallet')
    write('guidance', offline ? 'Keep this tab open. We’ll reconnect to the same wallet. Your receipt will show any payment or refund still due.' :
      'Checking your connection to the venue. Reconnecting won’t repeat a payment.')
    field('resume').hidden = !offline
    if (offline) action('resume', async () => reconnect())
  })
  setInterval(() => { refresh().catch(failed) }, 4000)
  await new Promise(() => undefined)
}

async function main() {
  if (!crossOriginIsolated || typeof SharedArrayBuffer === 'undefined' || !navigator.locks ||
    !window.Worker || !window.WebAssembly || !window.indexedDB || !window.BroadcastChannel || !crypto.subtle) {
    display('Browser unsupported', 'Open the private link in a browser that supports isolated WebAssembly memory and Web Locks. This device has not signed anything.')
    return
  }
  await navigator.locks.request('quorate-wallet', { ifAvailable: true }, async lock => {
    if (!lock) {
      if (initial && !pairing) {
        const bus = new BroadcastChannel('quorate-review')
        bus.postMessage(initial)
        bus.close()
      }
      return display('Wallet already open', 'Switch to your original wallet tab to review the request.')
    }
    if (!pairing && !localStorage.getItem('identity') && !await hasVault()) {
      display('Open your paired browser', 'This browser has no wallet identity. Return to the browser you paired on your phone. For first-time setup, scan the private pairing QR. No payment was sent from this tab.')
      return
    }
    if (pairing && !localStorage.getItem('identity')) {
      display('Create your wallet', 'Pair this browser and request 400 test CKB to open a channel. The operator reviews this one-time grant. Your wallet keys stay in this browser.')
      await new Promise<void>(resolve => action('setup', async () => {
        await navigator.storage.persist?.().catch(() => false)
        resolve()
      }))
    }
    await launch()
  })
}

main().catch(failed)
