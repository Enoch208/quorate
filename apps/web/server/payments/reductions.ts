import { randomBytes } from 'node:crypto'
import type postgres from 'postgres'
import { reducedTotal, regularTotal } from '../../lib/price.ts'
import type { Command, Slot } from '../../lib/testnet.ts'
import { Problem, validId } from './booking.ts'
import type { Profile } from './config.ts'
import { inventoryConfig } from './inventory.ts'
import { sealReduction } from './price.ts'
import { slotKey, type DB } from './store.ts'

type Tx = postgres.TransactionSql
type Offer = { id: string; slot: Slot; reduceAt?: string }
const stale = () => new Problem('The venue offer changed or expired. Refresh and review the latest slot.')

export async function migrateReductions(tx: Tx) {
  await tx`CREATE TABLE IF NOT EXISTS q_venue_reductions (
    pool text NOT NULL, previous text NOT NULL, revision text NOT NULL, slot text NOT NULL,
    effective_at timestamptz NOT NULL, approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    actor text NOT NULL CHECK (actor='V'), asset text NOT NULL CHECK (asset='test CKB'),
    players integer NOT NULL CHECK (players=10), seal text NOT NULL, PRIMARY KEY (pool,previous),
    FOREIGN KEY (pool,previous) REFERENCES q_venue_offers(pool,id),
    FOREIGN KEY (pool,revision) REFERENCES q_venue_offers(pool,id))`
}

async function active(db: Tx | DB, pool: string) {
  const [row] = await db`SELECT o.*,r.revision,r.effective_at,r.seal,d.price AS floor,
    r.effective_at <= clock_timestamp() AS due,
    EXISTS(SELECT FROM q_games WHERE slot=r.slot) AS published,
    EXISTS(SELECT FROM q_venue_slots WHERE resource=('venue/'||lower(o.resource))
      AND period && tstzrange(o.starts_at,o.ends_at,'[)') AND status IN ('booked','leased')) AS occupied
    FROM q_current_offers c JOIN q_venue_offers o USING (pool,id)
    LEFT JOIN q_venue_reductions r ON r.pool=c.pool AND r.previous=c.id
    LEFT JOIN q_venue_offers d ON d.pool=r.pool AND d.id=r.revision
    WHERE c.pool=${pool} AND o.deadline > clock_timestamp()`
  if (!row) return
  if (row.price !== regularTotal || (row.revision && row.floor !== reducedTotal)) throw stale()
  return row
}

export async function lookupOffer(db: Tx | DB, p: Profile): Promise<Offer | null> {
  if (!p.operatorDesk || p.practiceDigest !== undefined) return null
  const row = await active(db, p.pool)
  if (!row) return null
  const slot: Slot = {
    venue: row.venue, total: row.price, startsAt: row.starts_at.toISOString(), deadline: row.deadline.toISOString(),
  }
  slot.inventory = inventoryConfig({
    mode: 'operator', practice: false, resource: row.resource, timeZone: row.time_zone, endsAt: row.ends_at.toISOString(),
  }, slot)
  if (!row.revision) return { id: row.id, slot }
  if (row.published) {
    const [game] = await db`SELECT data::jsonb->'slot' AS slot FROM q_games WHERE pool=${p.pool}
      AND slot=${slotKey({ ...p, slot, inventory: slot.inventory })}`
    return game ? { id: game.slot.reduction?.revision ?? row.id, slot: game.slot } : null
  }
  if (row.occupied) return null
  const effectiveAt = row.effective_at.toISOString()
  const reduced: Slot = {
    ...slot, total: row.floor, reduction: { previous: row.id, revision: row.revision, prior: row.price, effectiveAt },
  }
  if (row.seal !== sealReduction(p, reduced)) throw stale()
  return row.due ? { id: row.revision, slot: reduced } : { id: row.id, slot, reduceAt: effectiveAt }
}

export async function assertCurrentOffer(tx: Tx, pool: string, id: string) {
  if (!validId(id)) throw stale()
  await tx`SELECT id FROM q_current_offers WHERE pool=${pool} FOR UPDATE`
  const row = await active(tx, pool)
  if (!row || (row.due ? row.revision : row.id) !== id || (row.revision && (row.occupied || row.published))) throw stale()
}

export async function reduceOffer(db: DB, p: Profile, actor: string, input: Extract<Command, { action: 'reduce' }>) {
  if (actor !== 'V' || p.standing || !p.operatorDesk || p.practiceDigest !== undefined || input.action !== 'reduce' ||
    Object.keys(input).length !== 5 || input.floor !== reducedTotal || input.attested !== true)
    throw new Problem('Only the operator can approve this fixed price for an unsold slot.')
  await db.begin(async tx => {
    await assertCurrentOffer(tx, p.pool, input.offer)
    const offer = await lookupOffer(tx, p)
    if (!offer || offer.id !== input.offer || offer.reduceAt || offer.slot.reduction || !offer.slot.inventory) throw stale()
    const { slot } = offer
    const inventory = offer.slot.inventory
    const key = slotKey({ ...p, slot, inventory })
    const [check] = await tx`SELECT clock_timestamp() AS now,
      EXISTS(SELECT FROM q_games WHERE slot=${key}) OR EXISTS(SELECT FROM q_venue_slots
        WHERE resource=${`venue/${inventory.resource.toLowerCase()}`} AND status IN ('leased','booked')
        AND period && tstzrange(${slot.startsAt},${inventory.endsAt},'[)')) AS sold`
    if (check.sold) throw new Problem('Only an unpublished slot with no calendar hold can be reduced.')
    const effectiveAt = input.effectiveAt === null ? check.now.toISOString() : input.effectiveAt
    const instant = Date.parse(effectiveAt)
    if (typeof effectiveAt !== 'string' || !Number.isFinite(instant) || new Date(instant).toISOString() !== effectiveAt ||
      instant < check.now.getTime() || instant >= Date.parse(slot.deadline))
      throw new Problem('Choose a time before joining closes, or reduce the price now.')
    const revision = randomBytes(24).toString('hex')
    const reduction = { previous: input.offer, revision, prior: slot.total, effectiveAt }
    const seal = sealReduction(p, { ...slot, reduction, total: reducedTotal })
    await tx`INSERT INTO q_venue_offers(pool,id,actor,venue,resource,time_zone,price,deadline,starts_at,ends_at)
      VALUES(${p.pool},${revision},${actor},${slot.venue},${inventory.resource},${inventory.timeZone},
        ${reducedTotal},${slot.deadline},${slot.startsAt},${inventory.endsAt})`
    await tx`INSERT INTO q_venue_reductions(pool,previous,revision,slot,effective_at,actor,asset,players,seal)
      VALUES(${p.pool},${input.offer},${revision},${key},${effectiveAt},${actor},'test CKB',10,${seal})`
  })
}
