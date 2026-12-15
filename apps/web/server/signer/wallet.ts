import { randomBytes } from 'node:crypto'
import { display } from '@quorate/domain'
import { priceSchedule } from '../../lib/price.ts'
import { createFiber } from '../fiber/index.ts'
import { payable, readInvoice } from '../fiber/invoice.ts'
import { check, endpoint, testnetChain } from '../fiber/rpc.ts'
import { approvalOrigin, requirePrivateNode, type SignerConfig } from './config.ts'
import type { Journal } from './journal.ts'
import { type Approval, digest, unpack } from './request.ts'

type Review = { approval: Approval; until: number; signedData: string }
const nonce = () => randomBytes(32).toString('hex')

export function wallet(config: SignerConfig, journal: Journal) {
  const { actor, player, venue } = config
  const origin = approvalOrigin(config)
  const port = createFiber({ [actor]: player, V: venue }, testnetChain)
  const pair = { sender: endpoint(player), receiver: endpoint(venue), venuePays: false }
  const requests = new Map<string, Review>()
  const locked = new Set<string>()

  async function prepare(a: Approval) {
    const { request, transfer, cap, cutoff } = a
    check(cutoff > Date.now(), 'SIGNER_EXPIRED')
    check(journal.status(request.hash) === 'pending', 'SIGNER_REPLAY')
    let prior = 0n
    for (const leg of journal.previous(request.game)) {
      const observation = await port.observe({ ...transfer, hash: leg.hash, amount: leg.amount })
      if (observation.status === 'released') continue
      check(observation.status === 'held' && leg.terms === journal.terms(a), 'SIGNER_UNCLEARED')
      prior += leg.amount
    }
    const total = prior + transfer.amount
    check(total <= cap && (!request.late || !prior) && priceSchedule(request.slot.total).some(r => total === r.share), 'SIGNER_LIMIT')
    await port.ready(actor, 'V', transfer.amount)
    const invoice = await readInvoice(pair, transfer)
    check(payable(invoice) === request.invoice && invoice, 'SIGNER_INVOICE')
    const before = await port.observe(transfer)
    check(before.status === 'open', 'SIGNER_UNCLEARED')
    return { until: Math.min(invoice.expiresAt - 5000, cutoff), prior: display(prior), total: display(total) }
  }

  async function review(link: unknown, device: unknown) {
    const approval = unpack(origin, config.gatewayToken, link, venue.key)
    const pinned = journal.device()
    if (!pinned) return { status: 'unpaired' }
    check(device === pinned, 'SIGNER_DIFFERENT_DEVICE')
    const { request, transfer } = approval
    const status = journal.status(request.hash)
    if (status !== 'pending') {
      const observed = status === 'approved' ? await port.observe(transfer) : undefined
      return { status, observed: observed?.status, hash: request.hash, checked: Date.now() }
    }
    const { until, prior, total } = await prepare(approval)
    const checked = Date.now()
    check(until > checked, 'SIGNER_EXPIRED')
    for (const [id, item] of requests) if (item.until <= checked) requests.delete(id)
    check(requests.size < 100, 'SIGNER_BUSY')
    const id = nonce()
    const signedData = JSON.stringify({
      domain: 'quorate.wallet.payment.v1', origin, chain: testnetChain, payer: player.key, payee: venue.key,
      actor, game: request.game, slot: request.slot, late: request.late, limit: request.limit,
      amount: request.amount, principal: String(transfer.amount), fee: '0', prior, total,
      hash: request.hash, invoiceDigest: digest(request.invoice), checked, until, id,
    })
    requests.set(id, { approval, until, signedData })
    return { status: 'pending', signedData }
  }

  async function decide(id: unknown, decision: unknown, signature: unknown) {
    check(typeof id === 'string' && (decision === 'approved' || decision === 'refused'), 'SIGNER_DECISION')
    const review = requests.get(id)
    check(review, 'SIGNER_REPLAY')
    const { approval, until, signedData } = review
    const { request, transfer } = approval
    const challenge = JSON.stringify([signedData, decision])
    const signed = journal.verifySignature(challenge, signature)
    requests.delete(id)
    check(until > Date.now(), 'SIGNER_EXPIRED')
    check(!locked.has(request.game), 'SIGNER_BUSY')
    locked.add(request.game)
    try {
      if (decision === 'approved') {
        await requirePrivateNode(player)
        const fresh = await prepare(approval)
        const terms = JSON.parse(signedData)
        check(fresh.until === until && until > Date.now() && fresh.total === terms.total, 'SIGNER_CHANGED')
      }
      journal.record(approval, decision, challenge, signed)
      if (decision === 'approved') {
        await port.send(transfer, request.invoice)
        const observed = await port.observe(transfer)
        return { status: decision, observed: observed.status, hash: request.hash, checked: Date.now() }
      }
      return { status: decision, hash: request.hash, checked: Date.now() }
    } finally {
      locked.delete(request.game)
    }
  }
  return { origin, pair: journal.pair, review, decide }
}
