import { existsSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { accept, confirmFunding, deviceStatus, publishInvitation } from '../../apps/web/server/device/provision.ts'
import { deviceJournal } from '../../apps/web/server/device/records.ts'
import { fundingAddress } from '../../apps/web/server/fiber/node.ts'
import { endpoint, testnetChain } from '../../apps/web/server/fiber/rpc.ts'
import { digest } from '../../apps/web/server/payments/config.ts'
import { service } from '../../apps/web/server/payments/service.ts'
import { connect, load, operating } from '../../apps/web/server/payments/store.ts'
import { create, json } from '../pilot/files.mjs'
import { active, requireSeat, reviewer } from './seat.mjs'

function grant(s) {
  const { funding, player } = reviewer(s)
  const recipient = fundingAddress(funding)
  requireSeat(recipient.startsWith('ckt1'), 'TESTNET_LOCK_REQUIRED')
  return { chain: testnetChain, amount: '400 test CKB', recipient, binding: digest(s.scope + player.key) }
}

export function reserveOnce(s) {
  const path = `${s.dir}/grant-request.json`
  const request = grant(s)
  const { db } = deviceJournal(s.device, false)
  try {
    db.exec('CREATE TABLE IF NOT EXISTS reviewer_grant (id INTEGER PRIMARY KEY CHECK(id=1), approval TEXT NOT NULL)')
    const row = db.prepare('SELECT funded FROM onboarding WHERE id=1').get()
    requireSeat(row?.funded === 0 && !existsSync(path) && !db.prepare('SELECT 1 FROM reviewer_grant').get(),
      'GRANT_ALREADY_RESERVED')
    db.prepare('INSERT INTO reviewer_grant VALUES (1,?)').run(digest(JSON.stringify(request)))
    create(path, request)
  } finally { db.close() }
}

export function checkGrant(s) {
  const request = grant(s)
  const { db } = deviceJournal(s.device)
  try {
    const row = db.prepare('SELECT approval FROM reviewer_grant WHERE id=1').get()
    requireSeat(row?.approval === digest(JSON.stringify(request)) && isDeepStrictEqual(request,
      json(`${s.dir}/grant-request.json`)), 'CHECK_ORIGINAL_GRANT')
  } finally { db.close() }
}

export async function reserveGrant(s) {
  requireSeat((await deviceStatus(s.device)).stage === 'awaiting-funding', 'NO_PENDING_GRANT')
  const { recipient } = grant(s)
  for (const node of Object.values(s.source.nodes)) {
    const prepared = fundingAddress((await endpoint(node).identity()).default_funding_lock_script)
    requireSeat(prepared && recipient !== prepared, 'PREPARED_WALLET_FORBIDDEN')
  }
  requireSeat(!await confirmFunding(s.device), 'ALREADY_FUNDED_REVIEW_EXISTING_CELL')
  reserveOnce(s)
}

export async function verifyGrant(s) {
  checkGrant(s)
  requireSeat((await deviceStatus(s.device)).stage === 'awaiting-funding', 'NO_PENDING_GRANT')
  requireSeat(await confirmFunding(s.device), 'WAIT_FOR_CONFIRMED_CELL')
}

export async function acceptOffer(s) {
  checkGrant(s)
  requireSeat((await deviceStatus(s.device)).stage === 'channel-requested', 'NO_PENDING_CHANNEL')
  requireSeat(await accept(s.device), 'WAIT_FOR_VENUE_OFFER')
}

export async function publishPractice(db, profile) {
  requireSeat(profile.device && profile.practiceDigest && profile.inventory?.practice &&
    !profile.operatorDesk && await operating(db, profile.pool), 'WAIT_FOR_READY_WORKER')
  let [game] = await load(db, profile)
  if (!game) {
    const view = await service(db, profile, 'P01', null)
    requireSeat(view.canCreate && view.offer && view.slot.inventory?.practice, 'CHECK_PRACTICE_SLOT')
    const publication = await service(db, profile, 'P01', null, { action: 'publish', offer: view.offer })
    ;[game] = await load(db, profile, publication.game.id)
  }
  requireSeat(game.inventory?.practice && game.engine.state === 'open' && Date.parse(game.slot.deadline) > Date.now(),
    'CHECK_EXISTING_PRACTICE_GAME')
  if (!game.inventory.calendarReference) {
    await service(db, profile, 'V', game.id, {
      action: 'grant', id: game.id, version: game.version, attested: true, calendarReference: `Practice-${game.id.slice(0, 12)}`,
    })
  }
  return game.id
}

export async function invite(s) {
  const profile = active(s)
  const db = connect(profile.database)
  try {
    const id = await publishPractice(db, profile)
    await publishInvitation(s.device, s.profile, id)
    return { stage: 'practice-invitation', run: digest(id).slice(0, 12) }
  } finally { await db.end() }
}
