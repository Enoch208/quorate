import { start, connect, ensure, post } from './node.js'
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
  display('Check your wallet', 'Couldn’t verify the connection or request. Reconnect in this browser, then check the original payment before trying again.')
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
const idle = 'Keep this wallet open while you join, approve a payment or collect a refund. Return to your invitation to continue.'
const format = (n: bigint) => `${String(n / 100000000n)}.${String(n % 100000000n / 1000000n).padStart(2, '0')}`
async function launch() {
  display('Connecting…', 'Checking the venue and your Fiber identity.')
  const { node, venue, pubkey } = await start(pairing)
  let reading = false
  let online = false
  write('public', pubkey)
  field('info').hidden = false
  let busy = false
  let funded = false
  let invite: string | null = null
  let last = ''
  function showInvite(game?: string) {
    if (!invite) return
    const url = new URL(invite)
    if (game) {
      ensure(/^[0-9a-f]{48}$/.test(game))
      url.pathname = `/dashboard/testnet/${game}`
    }
    field('invite').setAttribute('href', url.href)
    write('invite', game ? 'Return to your game' : 'Open practice invitation')
    field('invite').hidden = false
  }
  async function refresh() {
    if (reading) return
    reading = true
    try {
      const c = await channel(node, venue)
      const ready = c?.enabled && c.state.state_name === 'ChannelReady'
      const pending = Boolean(c || localStorage.getItem('opening'))
      if (online && !busy && ((!ready && !pending && !funded) || (ready && !invite))) {
        const stage = await post<{funded: boolean; invite: string | null}>('/setup', {})
        funded = stage.funded
        if (stage.invite && !invite) {
          const destination = new URL(stage.invite)
          ensure(destination.protocol === 'https:' && destination.hostname === location.hostname &&
            /^\/dashboard\/testnet\/[a-f0-9]{48}$/.test(destination.pathname))
          invite = destination.href
          last = ''
        }
      }
      const state = !online ? 'Offline' : ready ? 'Ready' : pending ? 'Confirming' : funded ? 'Funded' : 'Awaiting funds'
      write('state', state)
      write('balance', online && ready ? `${format(BigInt(c.local_balance) - BigInt(c.offered_tlc_balance))} test CKB` : '—')
      if (state === last || busy || !online) return
      last = state
      if (ready) {
        display('Wallet connected', idle)
        showInvite()
        return
      }
      if (pending) return display('Opening channel', 'Keep this page open while the venue accepts the channel and the testnet confirms it.')
      if (!funded) return display('Funding your wallet', 'Keep this tab open for the testnet confirmation. The operator provides 400 test CKB for channel setup.')
      display('Ready to open a channel', 'Lock 300 test CKB in a private channel with the venue. You’ll have 200 available and 100 in reserve. Network fees apply.')
      action('open', async () => {
        busy = true
        display('Opening channel', 'Waiting for your wallet.')
        ensure(!localStorage.getItem('opening') && !await channel(node, venue))
        const result = await node.openChannel({ pubkey: venue, public: false, funding_amount: '0x6fc23ac00' })
        ensure(/^0x[a-f0-9]{64}$/.test(result.temporary_channel_id))
        localStorage.setItem('opening', result.temporary_channel_id)
        busy = false
        last = ''
        await refresh()
      })
    } finally { reading = false }
  }
  async function present(link: string) {
    if (!link || busy || !online) return
    busy = true
    display('Checking invoice…', 'Confirming the amount, recipient and expiry on this device.')
    const offer = await review(node, venue, link)
    if (!online) return failed()
    if (!offer) {
      display('Already reviewed', 'Return to your game to see the payment status.')
      busy = false
      return
    }
    const { request, act } = offer
    display(`${request.amount} test CKB`, request.late ? 'Approve a payment to the venue for this place.' :
      request.slot.reduction ? `The venue lowered the price to ${request.slot.total} test CKB. All ten players must join before collection.` :
      'Reserve this amount. The venue can collect it if the game goes ahead.')
    field('details').hidden = false
    write('venue', request.slot.venue + (request.slot.inventory?.practice ? ' · Practice' : ''))
    write('slot', new Date(request.slot.startsAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }))
    write('limit', `${request.limit} test CKB`)
    write('approve', request.late ? 'Approve payment' : 'Approve reservation')
    function choose(yes: boolean) {
      return async () => {
        display('Checking your decision…', 'Keep your wallet open.')
        ensure(online)
        await act(yes)
        if (!online) return failed()
        display(yes ? 'Submitted to Fiber' : 'Declined', yes ?
          'Keep this tab open. Your receipt will update once both wallets confirm the result.' : 'Return to your game to continue.')
        showInvite(request.game)
        busy = false
      }
    }
    action('approve', choose(true))
    action('decline', choose(false))
  }
  const inbox = new BroadcastChannel('quorate-review')
  inbox.onmessage = event => { if (typeof event.data === 'string') present(event.data).catch(failed) }
  window.onhashchange = () => { present(fragment()).catch(failed) }
  connect(node, up => {
    online = up
    if (!up) return failed()
    refresh().then(() => { if (!pairing) return present(initial) }).catch(failed)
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
    if (!pairing && !localStorage.getItem('identity')) {
      display('Open your paired browser', 'This browser has no wallet identity. Return to the browser you paired on your phone. For first-time setup, scan the private pairing QR. No payment was sent from this tab.')
      return
    }
    if (pairing && !localStorage.getItem('identity')) {
      display('Create your wallet', 'Generate testnet keys in this browser. This pairs the browser and requests a one-time grant of 400 test CKB. Your keys stay here.')
      await new Promise<void>(resolve => action('setup', async () => {
        await navigator.storage.persist?.().catch(() => false)
        resolve()
      }))
    }
    await launch()
  })
}

main().catch(failed)
