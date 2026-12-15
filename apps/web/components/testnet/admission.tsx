import ArrowDown01Icon from '@hugeicons/core-free-icons/ArrowDown01Icon'
import CheckmarkCircle02Icon from '@hugeicons/core-free-icons/CheckmarkCircle02Icon'
import Ticket01Icon from '@hugeicons/core-free-icons/Ticket01Icon'
import { QRCodeSVG } from 'qrcode.react'
import { useEffect, useState } from 'react'
import type { AdmissionView, VenueAdmission } from '../../lib/admission'
import type { LiveGame } from '../../lib/testnet'
import { Icon } from '../icon'
import { AdmissionManual } from './admission-manual'
import { AdmissionScan } from './admission-scan'
import type { Submit } from './client'
import { localTime } from './venue'
import { useElapsed } from './wallet'
import './admission.css'

type Props = { game: LiveGame; submit: Submit; busy: boolean; stale: boolean }
type Player = Extract<AdmissionView, { role: 'player' }>

function PlayerPass({ game, entry, stale }: { game: LiveGame; entry: Player; stale: boolean }) {
  const { pass, player, checkedAt } = entry
  const expired = useElapsed(pass?.expiresAt)
  const [open, setOpen] = useState(false)
  if (checkedAt) return (
    <p className="admission-status" role="status">
      <Icon icon={CheckmarkCircle02Icon} size={20} />
      <span>Checked in · <time dateTime={checkedAt}>{localTime(game, checkedAt)}</time></span>
    </p>
  )
  if (!pass) return <p className="fine">Check-in has closed for this game.</p>
  if (expired || stale) return <p className="fine" role="status">Refresh to check your current booking pass.</p>
  return (
    <>
      <button type="button" aria-expanded={open} aria-controls="personal-pass" className="plain"
        onClick={() => setOpen(!open)}>
        <Icon icon={Ticket01Icon} size={20} />{open ? 'Hide pass' : 'Open pass'}
      </button>
      <div id="personal-pass" hidden={!open}>
        <div className="admission-card">
          <QRCodeSVG value={pass.code} size={174} level="M" marginSize={4} title="Booking pass QR code" />
          <div>
            <h3>Booking pass · {player}</h3>
            <b>{pass.code.match(/.{4}/g)?.join(' ')}</b>
            <p className="fine">Show this screen to venue staff. The code refreshes automatically.</p>
          </div>
        </div>
      </div>
    </>
  )
}

function VenueDesk({ game, submit, busy, stale, desk }: Props & { desk: VenueAdmission }) {
  const [result, setResult] = useState(desk.result)
  useEffect(() => {
    if (desk.result) setResult(desk.result)
  }, [desk.result])
  const total = desk.roster.filter(player => player.checkedAt).length
  const recorded = result && desk.roster.find(p => p.player === result.player && p.checkedAt === result.checkedAt)
  return (
    <>
      <div className="statement-heading">
        <h3>Check-in</h3>
        <span>{total} of {desk.roster.length} here</span>
      </div>
      {recorded && result && !stale && <p className="admission-status" role="status">
        <Icon icon={CheckmarkCircle02Icon} size={20} />
        <span>{result.player} {result.duplicate ? 'already checked in' : 'checked in'} · {localTime(game, result.checkedAt)}</span>
      </p>}
      {desk.open && !stale && <AdmissionScan disabled={busy} check={code =>
        submit({ action: 'attendance', game: game.id, request: { method: 'scan', code } })
      } />}
      {!desk.open && <p className="fine">Check-in has closed for this game.</p>}
      <AdmissionManual game={game} desk={desk} submit={submit} stale={stale} busy={busy} />
      <details>
        <summary>{stale ? 'Last known roster' : 'Attendance list'}<Icon icon={ArrowDown01Icon} /></summary>
        <dl className="admission-roster">
          {desk.roster.map(row => (
            <div key={row.seat}>
              <dt>{row.player}</dt>
              <dd>{row.checkedAt
                ? <time dateTime={row.checkedAt}>{localTime(game, row.checkedAt)}</time>
                : 'Not checked in'}</dd>
            </div>
          ))}
        </dl>
      </details>
    </>
  )
}

export function Admission(props: Props) {
  const entry = props.game.admission
  if (!entry) return null
  return (
    <section className="admission" aria-label={entry.role === 'venue' ? 'Player attendance' : 'Your booking pass'}>
      {entry.role === 'player'
        ? <PlayerPass game={props.game} entry={entry} stale={props.stale} />
        : <VenueDesk {...props} desk={entry} />}
    </section>
  )
}
