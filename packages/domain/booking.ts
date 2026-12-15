export const unit = 100_000_000n
export const pitch = 72n * unit
const maxAmount = (1n << 128n) - 1n
const validAmount = (amount: bigint) => typeof amount === 'bigint' && amount > 0n && amount <= maxAmount

export function display(amount: bigint) {
  if (amount < 0n || amount > maxAmount) throw new RangeError('Amount out of range')
  const fraction = (amount % unit).toString().padStart(8, '0').replace(/0+$/, '')
  return [amount / unit, fraction.padEnd(2, '0')].join('.')
}

export function schedule(total: bigint, sizes: readonly number[]) {
  if (!validAmount(total) || sizes.length < 1 || sizes.length > 3) throw new RangeError('Invalid offer')
  return sizes.map((size, index) => {
    if (
      !Number.isSafeInteger(size) ||
      size < 1 ||
      (index > 0 && sizes[index - 1] <= size) ||
      total % BigInt(size)
    ) {
      throw new RangeError('Expected decreasing group sizes with exact shares')
    }
    return { size, share: total / BigInt(size) }
  })
}

export const football = schedule(pitch, [10, 9, 8])
type Price = (typeof football)[number]

export function plan(limits: readonly bigint[], rates: readonly Price[] = football) {
  if (limits.length > rates[0].size || !limits.every(validAmount)) throw new RangeError('Invalid roster')
  const options = rates.map(({ size, share }) => ({
    size,
    share,
    eligible: limits.filter((limit) => limit >= share).length,
  }))
  const match = options.find((option) => option.eligible >= option.size)
  const collected = match ? BigInt(match.size) * match.share : 0n
  const reserved = limits.reduce((total, limit) => {
    const steps = rates.filter(({ share }) => share <= limit)
    return total + (steps.at(-1)?.share ?? 0n)
  }, 0n)
  return { options, match, collected, reserved, released: reserved - collected }
}

export function expand(
  original: readonly bigint[],
  joining: readonly bigint[],
  rates: readonly Price[] = football,
) {
  const before = plan(original, rates)
  const after = plan([...original, ...joining], rates)
  if (
    !before.match ||
    !after.match ||
    !joining.length ||
    before.match.size !== original.length ||
    after.match.size !== original.length + joining.length
  ) {
    throw new RangeError('The full group must qualify')
  }
  const credit = before.match.share - after.match.share
  const returned = credit * BigInt(original.length)
  const incoming = after.match.share * BigInt(joining.length)
  if (credit <= 0n || incoming !== returned) throw new RangeError('Unbalanced return')
  return { before: before.match, after: after.match, credit, returned, gross: before.collected + incoming }
}

const [full, , small] = football
const repeat = (count: number, amount: bigint): bigint[] => Array(count).fill(amount)
const interested = [...repeat(7, small.share), full.share, full.share]
export const waiting = plan(interested)
export const quoted = plan([...interested, full.share])
if (waiting.match || quoted.match?.size !== full.size) throw new Error('Invalid final-place scenario')
export const game = {
  interested: interested.length,
  capacity: full.size,
  share: quoted.match.share,
  total: quoted.collected,
}
export function join(limit: bigint) {
  if (!football.some((rate) => rate.share === limit)) throw new RangeError('Invalid limit')
  return plan([...interested, limit])
}
export const paidGame = expand(repeat(small.size, small.share), [full.share, full.share])
