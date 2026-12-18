import { start, ensure, hasVault, pairingSeat, post } from './node.js'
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
  for (const id of ['setup', 'open', 'withdraw', 'approve', 'decline', 'details', 'retry', 'invite', 'practice']) field(id).hidden = true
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
  const waiting = window.setTimeout(() => {
    write('status', 'Fiber is still starting. Keep this tab open on a steady connection. If you need to reconnect, use this same browser and keep its site data.')
  }, 15_000)
  const wallet = await start(pairing).finally(() => window.clearTimeout(waiting))
  const { node, venue, pubkey, phoneOrigin, actor } = wallet
  if (actor) write('network', `Device wallet · Player ${actor}`)
  let reading = false
  let online = false
  let generation = 0
  let queued = pairing ? '' : initial
  write('public', pubkey)
  field('info').hidden = false
  let busy = false
  let funded = false
  let invite: string | null = null
  let receipt: string | null = null
  let last = ''
  async function cancelOpening(id: string) {
    if (busy || !online) return
    busy = true
    const attempt = generation
    const current = () => online && generation === attempt && localStorage.getItem('opening') === id
    display('Checking both wallets', 'Keep this tab open while we check the request and the original test grant.')
    try {
      ensure(current() && (await post<{ clear: boolean }>('/opening', { id, withdraw: true })).clear)
      const c = await channel(node, venue)
      if (c) {
        ensure(current() && c.channel_id === id && !c.channel_outpoint && c.state.state_name === 'NegotiatingFunding' &&
          ['OUR_INIT_SENT', 'OUR_INIT_SENT|INIT_SENT'].includes(c.state.state_flags))
        await node.abandonChannel({ channel_id: c.channel_id })
        for (let i = 0; i < 15 && await channel(node, venue); i++) await new Promise(r => setTimeout(r, 200))
      }
      ensure(!await channel(node, venue) && current())
      localStorage.removeItem('opening')
      last = ''
      funded = false
      busy = false
      await refresh()
    } catch {
      display('Check channel status', 'We couldn’t confirm cancellation. Keep your wallet data. Reconnect to check the original request.')
      action('retry', async () => location.reload())
    }
  }
  function remember(game: string) {
    ensure(/^[0-9a-f]{48}$/.test(game))
    sessionStorage.setItem('reviewed-game', game)
  }
  function showInvite(originalOnly = false) {
    const game = sessionStorage.getItem('reviewed-game') ?? (originalOnly ? null : receipt)
    if (game) ensure(/^[0-9a-f]{48}$/.test(game))
    const destination = game && phoneOrigin ? `${phoneOrigin}/dashboard/testnet/${game}` : null
    if (destination) {
      field('invite').setAttribute('href', `${destination}#receipt`)
      write('invite', 'Open game receipt')
      field('invite').hidden = false
    }
    if (!originalOnly && invite && invite !== destination) {
      const link = destination ? 'practice' : 'invite'
      field(link).setAttribute('href', invite)
      write(link, actor ? 'Open game invitation' : 'Open practice invitation')
      field(link).hidden = false
    }
  }
  async function refresh() {
    if (reading || !online) return
    const version = generation
    reading = true
    try {
      const c = await channel(node, venue)
      if (!online || version !== generation) return
      const ready = c?.enabled && c.state.state_name === 'ChannelReady'
      const opening = localStorage.getItem('opening')
      const pending = Boolean(c || opening)
      if (!busy && ((!ready && !pending && !funded) || (ready && !invite && !receipt))) {
        const stage = await post<{funded: boolean; invite: string | null; receipt?: string | null}>('/setup', {})
        if (!online || version !== generation) return
        funded = stage.funded
        if (stage.receipt) {
          ensure(typeof stage.receipt === 'string' && /^[0-9a-f]{48}$/.test(stage.receipt))
          receipt = stage.receipt
        }
        if (stage.invite && !invite) {
          const destination = new URL(stage.invite)
          ensure(destination.origin === phoneOrigin && stage.invite === destination.origin + destination.pathname &&
            /^\/dashboard\/testnet\/[a-f0-9]{48}$/.test(destination.pathname))
          invite = destination.href
          last = ''
        }
      }
      const stale = !busy && opening && /^0x[a-f0-9]{64}$/.test(opening) &&
        (!c || (c.channel_id === opening && c.state.state_name === 'NegotiatingFunding' &&
          Number(c.created_at) + 60_000 <= Date.now())) &&
        (await post<{ clear: boolean }>('/opening', { id: opening, withdraw: false })).clear
      if (!online || version !== generation) return
      const state = ready ? 'Ready' : stale ? 'Stalled' : pending ? 'Confirming' : funded ? 'Funded' : 'Awaiting funds'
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
      if (stale && opening) {
        display('Channel request stalled', 'The venue has no matching request. Cancel this attempt to keep your wallet and use the same test grant. You’ll choose whether to open a new channel.')
        action('withdraw', () => cancelOpening(opening))
        return
      }
      if (!c && opening === 'pending')
        return display('Check channel status', 'The opening request has no confirmed result. Keep this tab open and ask the operator to check the original request.')
      if (pending) return display('Opening channel', 'Keep this page open while the venue accepts the channel and the testnet confirms it.')
      if (!funded) return display('Waiting for funding', actor
        ? 'Keep this tab open while Quorate sends your one-time grant of 400 test CKB and checks the network confirmations.'
        : 'The operator must approve your one-time grant of 400 test CKB. Keep this tab open until the transfer confirms.')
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
    const offer = await review(node, venue, link, remember, actor).catch(() => null)
    if (offer === null) return checkReceipt()
    if (!offer) {
      display('Already reviewed', 'Open the receipt to check the payment status.')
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
    if (pairing && !localStorage.getItem('identity') && !await hasVault()) {
      let seat: string | undefined
      try {
        seat = await pairingSeat(pairing)
      } catch {
        return display('Check your setup link', 'Check your connection and reopen your personal setup link. If it has expired or was already used, contact the organiser.')
      }
      if (seat) write('network', `Device wallet · Player ${seat}`)
      display('Create your wallet', seat
        ? 'Create your keys on this phone and request 400 test CKB for your channel. Keep this browser’s site data to sign payments and receive refunds.'
        : 'Pair this browser and request 400 test CKB to open a channel. The operator reviews this one-time grant. Your wallet keys stay in this browser.')
      await new Promise<void>(resolve => action('setup', async () => {
        display('Preparing your wallet', 'Keeping your signing keys in this browser.')
        await navigator.storage.persist?.().catch(() => false)
        resolve()
      }))
    }
    await launch()
  })
}

main().catch(failed)
