import { issues, replies, type SupportCommand } from '../../lib/support.ts'
import { Problem, validId } from './booking.ts'

function fields(value: unknown, keys: string[]): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)))
}

const revision = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
const reference = (value: unknown) => typeof value === 'string' && /^Q-[A-F\d]{16}$/.test(value)
export const invalid = () => new Problem('Choose a current payment and one of the listed support options.')

export function validate(data: unknown): asserts data is SupportCommand {
  if (!fields(data, ['action', 'game', 'version', 'request']) || data.action !== 'support' ||
    !validId(data.game) || !revision(data.version)) throw invalid()
  const r = data.request
  if (fields(r, ['operation', 'reference', 'revision', 'reply']) && r.operation === 'respond' &&
    reference(r.reference) && revision(r.revision) && typeof r.reply === 'string' && Object.hasOwn(replies, r.reply)) return
  if (fields(r, ['operation', 'line', 'issue']) || fields(r, ['operation', 'line', 'issue', 'appeal'])) {
    if (r.operation !== 'open' || typeof r.line !== 'string' || !/^leg-[1-9]\d{0,7}$/.test(r.line) ||
      typeof r.issue !== 'string' || !Object.hasOwn(issues, r.issue)) throw invalid()
    if (!Object.hasOwn(r, 'appeal')) return
    if (fields(r.appeal, ['reference', 'revision']) && reference(r.appeal.reference) && revision(r.appeal.revision)) return
  }
  throw invalid()
}

export function phoneSupport(data: unknown, id: string): SupportCommand {
  validate(data)
  if (data.game !== id || data.request.operation !== 'open') throw invalid()
  return data
}
