import { randomBytes } from 'node:crypto'
import { display, pitch } from '@quorate/domain'
import type postgres from 'postgres'
import type { Command } from '../../lib/testnet.ts'
import { Problem } from './booking.ts'
import type { Profile } from './config.ts'
import { inventoryConfig } from './inventory.ts'
import type { DB } from './store.ts'
import { assertCurrentOffer, migrateReductions } from './reductions.ts'
export { assertCurrentOffer, lookupOffer, reduceOffer } from './reductions.ts'

type Offer = Extract<Command, { action: 'offer' }>
type Transaction = postgres.TransactionSql

const minute = 60_000
const day = 24 * 60 * minute
const enabled = (p: Profile) => p.operatorDesk === true && p.practiceDigest === undefined


export async function migrateOffers(tx: Transaction) {
  await tx`CREATE TABLE IF NOT EXISTS q_venue_offers (
    pool text NOT NULL, id text NOT NULL, actor text NOT NULL CHECK (actor='V'),
    venue text NOT NULL, resource text NOT NULL, time_zone text NOT NULL, price text NOT NULL,
    deadline timestamptz NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (pool,id), CHECK (starts_at >= deadline + interval '2 minutes' AND ends_at > starts_at))`
  await tx`CREATE TABLE IF NOT EXISTS q_current_offers (
    pool text PRIMARY KEY, id text NOT NULL, FOREIGN KEY (pool,id) REFERENCES q_venue_offers(pool,id))`
  await migrateReductions(tx)
}

function utc(value: unknown) {
  const invalid = () => new Problem('Enter a valid date and time for each booking step.')
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)) throw invalid()
  const instant = Date.parse(value)
  if (!Number.isFinite(instant) || new Date(instant).toISOString().slice(0, 19) !== value.slice(0, 19)) throw invalid()
  return instant
}

function terms(input: Offer, now: number) {
  if (input?.action !== 'offer' || Object.keys(input).length !== 7)
    throw new Problem('Check the venue offer details.')
  if (typeof input.venue !== 'string' || /\p{C}/u.test(input.venue) ||
    !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,’'&()+/-]{1,79}$/u.test(input.venue.trim()))
    throw new Problem('Enter a venue name between 2 and 80 characters.')
  if (typeof input.resource !== 'string' || /\p{C}/u.test(input.resource))
    throw new Problem('Enter the field name as it appears on your calendar.')
  const deadline = utc(input.deadline)
  const start = utc(input.startsAt)
  const end = utc(input.endsAt)
  if (!Number.isSafeInteger(now) || deadline <= now || deadline - now > 120 * minute)
    throw new Problem('Choose a joining deadline within the next two hours.')
  if (start - deadline < 2 * minute || start - now > 365 * day)
    throw new Problem('Choose a kick-off within a year, at least two minutes after joining closes.')
  if (end - start < minute || end - start > day)
    throw new Problem('Choose a slot lasting between one minute and 24 hours.')
  const slot = {
    venue: input.venue.trim().replace(/ +/g, ' '), total: display(pitch),
    startsAt: new Date(start).toISOString(), deadline: new Date(deadline).toISOString(),
  }
  const inventory = inventoryConfig({
    mode: 'operator', practice: false, resource: input.resource, timeZone: input.timeZone, endsAt: input.endsAt,
  }, slot)
  if (!inventory) throw new Problem('Choose the field and venue time zone.')
  return { ...slot, inventory }
}

export async function makeOffer(db: DB, p: Profile, actor: string, input: Offer, now: number): Promise<void> {
  if (actor !== 'V' || !enabled(p)) throw new Problem('Only the venue operator can offer this slot.')
  const { venue, inventory, total, startsAt, deadline } = terms(input, now)
  const id = randomBytes(24).toString('hex')
  await db.begin(async tx => {
    await tx`INSERT INTO q_venue_offers (pool,id,actor,venue,resource,time_zone,price,deadline,starts_at,ends_at)
      VALUES (${p.pool},${id},${actor},${venue},${inventory.resource},${inventory.timeZone},${total},
        ${deadline},${startsAt},${inventory.endsAt})`
    await tx`INSERT INTO q_current_offers (pool,id) VALUES (${p.pool},${id})
      ON CONFLICT (pool) DO UPDATE SET id=excluded.id`
    await assertCurrentOffer(tx, p.pool, id)
  })
}
