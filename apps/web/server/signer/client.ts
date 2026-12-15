export {}

function get(id: string) {
  const element = document.getElementById(id)
  if (!element) throw new Error('SIGNER_UI')
  return element
}

const text = (id: string, value: string) => {
  get(id).textContent = value
}
const base64 = (value: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(value)))
const time = (timestamp: number | string, timeZone = 'Europe/London') => new Date(timestamp).toLocaleString('en-GB', {
  timeZone, timeZoneName: 'short', day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
})
const input = get('code') as HTMLInputElement
let link: string | null

type Reply = { status: string; signedData?: string; error?: string; hash?: string; checked?: number; observed?: string }
type Identity = { privateKey: CryptoKey; device: string }
let unlock: (() => void) | undefined
let review: string | undefined
let identity: Identity | undefined
let submitting = false

function show(title: string, message: string, section?: string) {
  text('title', title)
  text('message', message)
  for (const id of ['pair', 'payment', 'receipt', 'retry', 'error']) get(id).hidden = id !== section
  get('title').focus({ preventScroll: true })
}

function failure(error: unknown) {
  const known: Record<string, string> = {
    SIGNER_PAIR: 'Check the pairing code and try again.',
    SIGNER_EXPIRED: 'The approval window has closed. Return to the booking to check your place.',
    SIGNER_LIMIT: 'This payment exceeds the amount allowed for this booking.',
    SIGNER_UNCLEARED: 'A previous payment needs to finish before you can approve this one.',
    SIGNER_LINK: 'Open the latest request from your booking.',
    SIGNER_LOCKED: 'A wallet review is already open. Finish or close that tab first.',
  }
  const code = error instanceof Error ? error.message : ''
  if (code === 'SIGNER_DIFFERENT_DEVICE') {
    show('Use your paired browser', 'Open this request in the browser originally paired with this wallet. If its data was cleared, ask the wallet operator to check outstanding payments before recovery.')
    unlock?.()
    return
  }
  if (code === 'SIGNER_ORIGIN') {
    show('Check the wallet address', 'Open the original wallet link from your booking. Pairing and payment are blocked at this address.')
    unlock?.()
    return
  }
  text('error', known[code] ?? 'The wallet could not verify this request. Check the original payment before trying again.')
  get('error').hidden = false
  if (code !== 'SIGNER_PAIR') {
    get('retry').hidden = false
    get('payment').hidden = true
    get('pair').hidden = true
    unlock?.()
  }
}

async function post(path: string, data: object): Promise<Reply> {
  const response = await fetch(path, {
    method: 'POST', cache: 'no-store', redirect: 'error', credentials: 'omit',
    headers: { 'Content-Type': 'application/json', 'X-Quorate-Wallet': 'v1' },
    body: JSON.stringify(data), signal: AbortSignal.timeout(40000),
  })
  const answer: Reply = await response.json()
  if (!response.ok) throw new Error(answer.error)
  return answer
}

async function keys(save?: Identity): Promise<Identity | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('quorate-local-approval', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('signer')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('signer', save ? 'readwrite' : 'readonly')
      const store = transaction.objectStore('signer')
      if (save) store.add(save, 'browser')
      const read = store.get('browser')
      transaction.oncomplete = () => resolve(read.result)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    db.close()
  }
}

function result(reply: Reply) {
  const refused = reply.status === 'refused'
  show(refused ? 'Payment refused' : 'Approval recorded',
    refused ? 'Your wallet blocked this payment. Return to the booking to check any earlier holds.'
      : 'Your wallet signed this request. Return to the booking for the latest receipt.', 'receipt')
  const description: Record<string, string> = {
    held: 'Held on both wallets', paid: 'Paid to the venue', released: 'Hold released',
  }
  const state = refused ? 'Refused on this device' : description[reply.observed ?? ''] ?? 'Checking payment'
  text('receipt', `${state} · ${time(reply.checked ?? Date.now())} · ${reply.hash}`)
  unlock?.()
}

async function load() {
  identity = await keys()
  const reply = await post('/review', { link, device: identity?.device })
  if (reply.status === 'unpaired') {
    show('Pair your browser', 'This device will store your approval key. Use the same browser each time and keep its data. Avoid private browsing.', 'pair')
    return
  }
  if (reply.status !== 'pending') return result(reply)
  if (!identity || !reply.signedData) throw new Error('SIGNER_DIFFERENT_DEVICE')
  review = reply.signedData
  const data = JSON.parse(review)
  if (data.origin !== location.origin || data.domain !== 'quorate.wallet.payment.v1') throw new Error('SIGNER_ORIGIN')
  show(data.late ? 'Approve payment' : 'Approve hold', data.late ?
    'The venue can collect this share now. If it declines your place, request a refund in Quorate.' :
    data.slot.reduction ? 'The venue reduced the total for ten players. If fewer join, your hold will be released.' :
    'Your wallet will hold this amount. The venue can collect your share when enough players join. Unused holds are released.', 'payment')
  const calendar = data.slot.inventory
  const label = calendar?.practice === false ? 'Venue calendar' : 'Practice booking'
  const end = calendar ? ` to ${time(calendar.endsAt, calendar.timeZone)}` : ''
  text('venue', data.slot.venue)
  text('when', `${label} · ${time(data.slot.startsAt, calendar?.timeZone)}${end} · test CKB`)
  text('cost', data.slot.total)
  for (const key of ['game', 'payee', 'hash', 'chain', 'prior', 'amount', 'limit']) text(key, data[key])
  text('action', data.late ? 'Pay now' : 'Hold now')
  text('approve', `Approve ${data.amount} test CKB`)
  text('expires', `Approve before ${time(data.until, calendar?.timeZone)}. Wallet checked at ${time(data.checked, calendar?.timeZone)}.`)
}

async function interact(fn: () => Promise<void>) {
  if (submitting) return
  submitting = true
  const controls = document.querySelectorAll('button, input') as NodeListOf<HTMLButtonElement | HTMLInputElement>
  for (const control of controls) control.disabled = true
  try {
    await fn()
  } catch (error) {
    failure(error)
  } finally {
    submitting = false
    for (const control of controls) control.disabled = false
  }
}

get('pairForm').onsubmit = event => {
  event.preventDefault()
  void interact(async () => {
    if (!identity) {
      const key = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
      const device = base64(await crypto.subtle.exportKey('spki', key.publicKey))
      identity = await keys({ privateKey: key.privateKey, device })
    }
    if (!identity || identity.privateKey.extractable) throw new Error('SIGNER_KEY')
    const code = input.value.trim()
    input.value = ''
    await post('/pair', { code, device: identity.device })
    await load()
  })
}

for (const [id, decision] of [['approve', 'approved'], ['refuse', 'refused']]) {
  get(id).onclick = () => interact(async () => {
    if (!identity || !review || identity.privateKey.extractable) throw new Error('SIGNER_KEY')
    const data = new TextEncoder().encode(JSON.stringify([review, decision]))
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.privateKey, data)
    result(await post('/decide', { id: JSON.parse(review).id, signature: base64(signature), decision }))
  })
}
get('retry').onclick = () => location.reload()

async function start() {
  if (location.origin !== document.documentElement.dataset.walletOrigin) throw new Error('SIGNER_ORIGIN')
  if (!window.isSecureContext || !navigator.locks || !crypto.subtle || !window.indexedDB) {
    show('Browser unavailable', 'Open the invitation in a browser that supports secure key storage and tab locking.')
    return
  }
  link = location.hash.slice(1) || sessionStorage.getItem('request')
  if (!link) {
    show('Test wallet', 'Open a payment request from your Quorate booking to review it here.')
    return
  }
  sessionStorage.setItem('request', link)
  history.replaceState(null, '', '/')
  await navigator.locks.request('quorate-wallet', { ifAvailable: true }, async lock => {
    if (!lock) throw new Error('SIGNER_LOCKED')
    const open = new Promise<void>(resolve => { unlock = resolve })
    await load()
    await open
  })
}

start().catch(failure)
