import ArrowUpRight01Icon from '@hugeicons/core-free-icons/ArrowUpRight01Icon'
import { useEffect, useState } from 'react'
import type { LiveGame } from '../../lib/testnet'
import { Icon } from '../icon'
import { localTime } from './venue'

export type ApprovalWallet = { kind: 'phone'; origin?: string; device?: boolean } | { kind: 'local' }
export const deviceNotice = 'This browser signs your Fiber payments. Keep your wallet tab open. If your phone sleeps, return to that tab to reconnect.'
export const phoneNotice = 'This phone signs your approval. A dedicated Fiber node on your Mac signs the payment.'
export const teamNotice = 'You set the limit. Quorate signs the payment from your assigned wallet. Test CKB has no cash value.'

export function useElapsed(iso: string | undefined) {
  const [elapsed, setElapsed] = useState('')
  useEffect(() => {
    if (!iso) return
    const remaining = Date.parse(iso) - Date.now()
    if (remaining > 2_147_483_647) return
    const timer = setTimeout(() => setElapsed(iso), Math.max(0, remaining))
    return () => clearTimeout(timer)
  }, [iso])
  return !!iso && (iso === elapsed || !(Date.parse(iso) > Date.now()))
}

function approvedOrigin(url: string, wallet: ApprovalWallet) {
  if (!URL.canParse(url)) return false
  const link = new URL(url)
  if (!link.hash || url !== `${link.origin}/${link.hash}`) return false
  if (wallet.kind === 'phone') return link.protocol === 'https:' && link.origin === wallet.origin
  return link.protocol === 'http:' && link.hostname === '127.0.0.1' && !!link.port
}

export function WalletRequest({ game, blocked, wallet }: { game: LiveGame; blocked: boolean; wallet: ApprovalWallet }) {
  const request = game.walletRequest
  const elapsed = useElapsed(request?.expiresAt)
  if (!request || blocked) return null
  if (elapsed) return <p role="status" className="fiber-warning">The wallet request expired. Checking the hold before you can try again.</p>
  if (!approvedOrigin(request.url, wallet)) return <p role="alert" className="fiber-warning">This wallet address is unavailable. Refresh to check the request.</p>
  return (
    <div className="fiber-approval">
      <p className="fine" role="status">
        Approval {request.index} of {request.count} · Expires at{' '}
        <time dateTime={request.expiresAt}>
          {localTime(game, request.expiresAt)}
        </time>
      </p>
      <div className="actions">
        <a className="pill" target="_blank" rel="noopener noreferrer" href={request.url}>
          Review in wallet <Icon icon={ArrowUpRight01Icon} />
        </a>
      </div>
      <p className="fine">{wallet.kind === 'phone' && wallet.device
        ? 'Approve or decline in your original wallet tab. Return here to check your receipt before requesting another payment.'
        : wallet.kind === 'phone'
        ? 'Your phone wallet opens in a new tab. Approve or decline there, then return to this invitation. Tap Refresh to check the result.'
        : 'Your local wallet opens in a new tab. Approve or decline there, then return here to check the result.'}</p>
    </div>
  )
}
