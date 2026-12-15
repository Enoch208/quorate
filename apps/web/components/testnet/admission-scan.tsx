import QrCodeScanIcon from '@hugeicons/core-free-icons/QrCodeScanIcon'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { Icon } from '../icon'

type Scanner = {
  new (options: { formats: string[] }): {
    detect(video: HTMLVideoElement): Promise<{ rawValue: string }[]>
  }
  getSupportedFormats(): Promise<string[]>
}

function scanner() {
  return (window as Window & { BarcodeDetector?: Scanner }).BarcodeDetector
}

type Props = { disabled: boolean; check: (code: string) => Promise<boolean> }
const codePattern = /^[A-F0-9]{16}$/

export function AdmissionScan({ disabled, check }: Props) {
  const [available, setAvailable] = useState(false)
  const [active, setActive] = useState(false)
  const [warning, warn] = useState('')
  const [code, setCode] = useState('')
  const camera = useRef<HTMLVideoElement>(null)
  const confirm = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const Reader = scanner()
    if (Reader?.getSupportedFormats && navigator.mediaDevices)
      void Reader.getSupportedFormats().then(formats => setAvailable(formats.includes('qr_code')), () => setAvailable(false))
  }, [])

  useEffect(() => {
    const video = camera.current
    const Reader = scanner()
    if (!active || !video || !Reader) return
    let mounted = true
    let stream: MediaStream | undefined
    let timer: ReturnType<typeof setTimeout>
    function close() {
      for (const track of stream?.getTracks() ?? []) track.stop()
      if (video) video.srcObject = null
    }
    function cancel() {
      setActive(false)
    }
    function stopOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') cancel()
    }
    async function start(target: HTMLVideoElement, Detector: Scanner) {
      try {
        const reader = new Detector({ formats: ['qr_code'] })
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        if (!mounted) return close()
        target.srcObject = stream
        await target.play()
        const read = async () => {
          if (!mounted) return
          const found = (await reader.detect(target)).find(item => codePattern.test(item.rawValue))
          if (!mounted) return
          if (found) {
            setCode(found.rawValue)
            cancel()
            confirm.current?.focus()
          } else timer = setTimeout(() => read().catch(fail), 250)
        }
        await read()
      } catch {
        fail()
      }
    }
    function fail() {
      if (!mounted) return
      warn('The camera couldn’t read the pass. Enter the code below.')
      cancel()
    }
    document.addEventListener('visibilitychange', cancel)
    document.addEventListener('keydown', stopOnEscape)
    void start(video, Reader)
    return () => {
      mounted = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', cancel)
      document.removeEventListener('keydown', stopOnEscape)
      close()
    }
  }, [active])

  async function admit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled) return
    const value = code.replaceAll(' ', '').toUpperCase()
    if (!codePattern.test(value)) return warn('Enter all 16 characters from the player’s pass.')
    setActive(false)
    warn('')
    if (await check(value)) setCode('')
  }

  return (
    <form onSubmit={admit} className="admission-scan">
      <label htmlFor="admission-code">Pass code</label>
      {available && <button type="button" className="plain" disabled={disabled}
        onClick={() => { warn(''); setActive(!active) }} aria-expanded={active}>
        <Icon icon={QrCodeScanIcon} size={19} />{active ? 'Stop camera' : 'Scan QR code'}
      </button>}
      {active && <video muted playsInline ref={camera} aria-label="Point the camera at the booking pass" />}
      <input id="admission-code" type="text" disabled={disabled} spellCheck={false} name="pass"
        autoComplete="off" autoCapitalize="characters" maxLength={19} value={code} required
        aria-describedby="admission-hint" onChange={e => { warn(''); setCode(e.target.value.toUpperCase()) }} />
      <button className="pill" ref={confirm} type="submit" disabled={disabled}>Check in</button>
      <p id="admission-hint" className="fine" role={warning ? 'alert' : undefined}>
        {warning || 'Use the 16 characters on the player’s current pass.'}
      </p>
    </form>
  )
}
