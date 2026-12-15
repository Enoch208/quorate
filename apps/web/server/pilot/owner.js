const el = id => document.getElementById(id)
const visible = (id, show) => { el(id).hidden = !show }
const text = (id, value) => { el(id).textContent = value || '' }
const buttons = document.querySelectorAll('nav button')
const endpoint = `/owner-session/${location.port || '443'}/`
const deviceSteps = {
  'awaiting-pairing': 'Pair this phone to create a wallet in your browser.',
  expired: 'The pairing link expired. Refresh to check for a new one.',
  registering: 'Keep the wallet open while it connects to the venue.',
  'wallet-unreachable': 'Reconnect in the browser you used to pair the wallet.',
  'awaiting-funding': 'Keep the wallet open while the test CKB grant is verified.',
  funded: 'The grant is ready. Open the channel in your wallet.',
  'channel-requested': 'Waiting for the venue to accept the channel.',
  'acceptance-unresolved': 'Channel acceptance needs review. Do not open another channel.',
  confirming: 'Keep the wallet open while the channel is confirmed.',
  ready: 'The channel is ready. Open the invitation to review your share.',
}
let proof = sessionStorage.getItem('proof')
let expiry
let pending = false
let view

function notice(message, error = false) {
  text('notice', message)
  el('notice').toggleAttribute('data-error', error)
}

function select(tab) {
  for (const button of buttons) {
    visible(button.getAttribute('aria-controls'), button === tab)
    if (button === tab) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
  }
  el('confirm').value = ''
  notice('')
}
for (const button of buttons) button.onclick = () => select(button)

function signOut(message) {
  clearTimeout(expiry)
  sessionStorage.removeItem('proof')
  sessionStorage.removeItem('until')
  proof = null
  view = undefined
  for (const a of document.querySelectorAll('a')) a.removeAttribute('href')
  for (const rows of document.querySelectorAll('details div')) rows.replaceChildren()
  for (const field of document.querySelectorAll('input,textarea')) field.value = ''
  for (const id of ['desk', 'refresh', 'logout']) visible(id, false)
  visible('login', true)
  select(buttons[0])
  notice(message)
  el('access').focus()
}

async function send(action, args = {}) {
  const response = await fetch(endpoint, {
    method: 'POST', cache: 'no-store', redirect: 'error', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...(action !== 'login' && { proof }), ...args }),
  })
  if (!response.ok) throw new Error(String(response.status))
  return response.json()
}

function codes(id, entries) {
  const panel = el(id)
  const rows = panel.querySelector('div')
  rows.replaceChildren()
  for (const [label, value] of Object.entries(entries)) {
    if (!value) continue
    const row = el('codeRow').content.cloneNode(true)
    const field = row.querySelector('input')
    field.id = id + rows.childElementCount
    field.value = value
    const name = row.querySelector('label')
    name.htmlFor = field.id
    name.textContent = label
    const button = row.querySelector('button')
    button.setAttribute('aria-label', `Copy ${label} code`)
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(value)
        button.textContent = 'Copied'
      } catch {
        field.focus()
        field.select()
        button.textContent = 'Select'
      }
    }
    rows.append(row)
  }
  panel.hidden = !rows.childElementCount
}

function render(data) {
  if (view?.game !== data.game || view?.gameStatus !== data.gameStatus || view?.canBook !== data.canBook || view?.canCancel !== data.canCancel)
    el('confirm').value = ''
  view = data
  for (const key of ['wallet', 'invitation', 'weekly', 'venue', 'practice']) {
    const a = el(`${key}Link`)
    if (data[key]) a.href = data[key]
    else a.removeAttribute('href')
    a.hidden = !data[key]
  }
  text('device', deviceSteps[data.device] || data.device || 'Checking the wallet connection.')
  el('walletLink').querySelector('span').textContent = data.wallet?.includes('#pair=') ? 'Pair this phone' : 'Open wallet'
  text('practiceHelp', data.invitation ? 'Join as P10. Review your limit in the invitation before approving it in your wallet.' : 'The practice link appears when the game is ready.')
  text('venueHelp', data.venue ? 'Block the slot on the venue calendar first. Record its reference on the venue desk.' : 'The venue desk is unavailable. Refresh to check again.')
  text('weeklyStatus', data.weeklyStatus || (data.canActivate ? 'Register this browser for P02.' : 'Check the weekly wallet for your approval and receipts.'))
  el('weeklyLink').querySelector('span').textContent = data.canActivate ? 'Register weekly wallet' : 'Open weekly wallet'
  codes('practiceCodes', { 'Player P10': data.p10Code, 'Captain P01': data.p01Code, 'Practice desk': data.practiceCode })
  codes('weeklyCodes', { 'Weekly player P02': data.weeklyCode })
  codes('venueCodes', { 'Venue desk': data.venueCode })
  codes('players', data.playerCodes || {})
  visible('activation', data.canActivate)
  visible('gamePanel', data.game || data.gameStatus || data.canBook || data.canCancel)
  text('game', data.game)
  text('gameStatus', data.gameStatus)
  visible('team', data.canBook || data.canCancel)
  text('share', `${data.share} test CKB`)
  text('total', `${data.total} test CKB`)
  const mode = data.canBook ? 'BOOK' : 'CANCEL'
  el('confirm').pattern = mode
  text('confirmLabel', `Type ${mode} to confirm`)
  text('impact', data.canBook
    ? `P02 has a hold. Add ${data.players - 1} prepared players and collect the pitch fee from all ${data.players} test wallets.`
    : `Cancel this game and submit ${data.players - 1} refund claims. P02 must claim ${data.share} test CKB separately in the weekly wallet. Check the receipt for payment.`)
  text('commit', data.canBook ? 'Book practice game' : 'Cancel game and request refunds')
  if (data.canBook && data.gameStatus?.startsWith('Resume booking')) {
    text('impact', 'Continue with the original players and payment records. Review the existing holds and receipts before you confirm.')
    text('commit', 'Resume practice booking')
  }
  text('checked', `Fiber testnet · Checked ${new Date(data.checked).toLocaleTimeString()}`)
  visible('login', false)
  for (const id of ['desk', 'refresh', 'logout']) visible(id, true)
}

function scheduleLock() {
  clearTimeout(expiry)
  expiry = setTimeout(() => signOut('Your session expired. Sign in again.'), Number(sessionStorage.getItem('until')) - Date.now())
}

async function run(action, args = {}) {
  if (pending) return
  pending = true
  const changed = action === 'team' || action === 'activate'
  const controls = document.querySelectorAll('button')
  for (const control of controls) control.disabled = true
  notice(changed ? 'Submitting your request…' : 'Checking access and status…')
  try {
    if (action === 'login') {
      const result = await send('login', args)
      proof = result.proof
      sessionStorage.setItem('proof', proof)
      sessionStorage.setItem('until', result.until)
      el('access').value = ''
      scheduleLock()
    } else if (changed) {
      await send(action, { ...args, review: view.review })
      el('key').value = ''
      el('confirm').value = ''
    } else if (action === 'logout') {
      await send(action)
      return signOut('Signed out.')
    }
    if (!proof) return
    visible('login', false)
    visible('logout', true)
    visible('refresh', true)
    const status = await send('status')
    if (!proof) return
    render(status)
    notice(action === 'activate' ? 'Key submitted. Open the weekly wallet to check it and review your limit.'
      : changed ? 'Request submitted. Check the wallet receipt for the outcome.' : '')
    if (action === 'login') document.querySelector('h1').focus()
  } catch (error) {
    if (action === 'logout') return signOut('This tab is locked.')
    if (error.message === '403') return signOut(action === 'login' ? 'Check your owner code.' : 'Sign in again to continue.')
    const message = error.message === '429' ? 'Too many requests. Wait a minute before trying again.'
      : error.message === '422' ? 'Copy the complete public key from your weekly wallet.'
      : changed ? 'The result is unclear. Refresh and check the weekly wallet before taking another action.'
      : 'Status unavailable. Refresh to check again.'
    if (changed && error.message !== '422') {
      visible('activation', false)
      visible('team', false)
    }
    notice(message, true)
    el('notice').scrollIntoView({ block: 'nearest' })
  } finally {
    for (const control of controls) control.disabled = false
    pending = false
  }
}

function submit(id, callback) {
  el(id).onsubmit = event => { event.preventDefault(); callback() }
}
submit('login', () => run('login', { code: el('access').value.trim() }))
submit('activation', () => run('activate', { publicKey: el('key').value.trim() }))
submit('team', () => run('team', { mode: view.canBook ? 'BOOK' : 'CANCEL', confirmation: el('confirm').value }))
el('refresh').onclick = () => run('status')
el('logout').onclick = () => run('logout')
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !proof) return
  if (Date.now() >= Number(sessionStorage.getItem('until'))) signOut('Your session expired. Sign in again.')
  else run('status')
})
if (proof) { scheduleLock(); run('status') }
