import { useEffect, useState } from 'react'
import { publicApprovalKey } from '../../lib/mandate'
import type { MandateAgent } from '../../lib/weekly'

type State = { scope: string; pin?: string; error?: string; busy?: true }

const failure = (reason: unknown) => reason instanceof Error ? reason.message : 'Approval key storage is unavailable.'

export function useWeeklyKey(agent?: MandateAgent) {
  const { origin, actor, wallet, chainHash, pool, approvalKey } = agent ?? {}
  const scope = agent && JSON.stringify([origin, actor, wallet, chainHash, approvalKey])
  const [state, setState] = useState<State>()
  useEffect(() => {
    if (!scope || !origin || !actor || !wallet || !chainHash || !pool) return
    let current = true
    publicApprovalKey({ origin, actor, wallet, chainHash, pool, approvalKey }).then(value => {
      if (current) setState({ scope, pin: value })
    }, reason => {
      if (current) setState({ scope, error: failure(reason) })
    })
    return () => { current = false }
  }, [scope, origin, actor, wallet, chainHash, pool, approvalKey])
  const matching = state && state.scope === scope ? state : undefined
  return {
    ready: Boolean(matching?.pin && matching.pin === agent?.approvalKey),
    pin: matching?.pin, error: matching?.error, busy: !matching || matching.busy,
    create: async () => {
      if (!scope || !agent || agent.approvalKey || matching?.pin) return
      setState({ scope, busy: true })
      try {
        const pin = await publicApprovalKey(agent, true)
        setState({ scope, pin })
      } catch (reason) {
        setState({ scope, error: failure(reason) })
      }
    },
  }
}

export function WeeklyKey({ agent, local }: { agent: MandateAgent; local: ReturnType<typeof useWeeklyKey> }) {
  const [feedback, setFeedback] = useState('')
  const copy = async () => {
    if (!local.pin) return
    try {
      await navigator.clipboard.writeText(local.pin)
      setFeedback('Public key copied.')
    } catch {
      setFeedback('Select the public key above and copy it manually.')
    }
  }
  if (local.ready) return <p className="fine" role="status">Approval key verified for {agent.actor} on this browser.</p>
  return (
    <section className="weekly-key">
      <h3>Auto-join approval key</h3>
      {local.busy ? <p role="status">Checking this browser…</p> : local.error ? <p role="alert">{local.error}</p> :
        agent.approvalKey ? (
          <p role="alert">This browser doesn’t have the registered key. Return to your original browser profile.
            If you’ve lost it, ask the operator to stop the dedicated agent before enrolling again.</p>
        ) : (
          <>
            <p>Use a private browser profile you control. The key stays here, so you’ll need this profile to change or revoke auto-join.</p>
            {local.pin ? (
              <>
                <label>Public approval key
                  <textarea readOnly rows={4} value={local.pin} onFocus={event => event.target.select()} />
                </label>
                <button type="button" className="plain" onClick={copy}>Copy public key</button>
                {feedback && <p role="status">{feedback}</p>}
                <p className="fine">Give this public key to the operator through a separate channel for wallet {agent.actor}.
                  Keep your access code private. Refresh after registration.</p>
              </>
            ) : (
              <button className="plain" type="button" onClick={local.create}>Create approval key</button>
            )}
            <p className="fine">Registration alone cannot start payments. You still need to review and sign a schedule.</p>
          </>
        )}
    </section>
  )
}
