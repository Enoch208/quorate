// Keep the managed route online before the ten devices have finished pairing.
import { existsSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { startPhone } from '../../apps/web/server/phone/index.ts'
import { startDesk } from '../../apps/web/server/phone/desk.ts'

const active = () => existsSync('/state/independent.json')
let managed
if (!active()) {
  managed = await startPhone('/managed.json')
  while (!active()) await wait(2000)
}
await managed?.stop()
await startPhone('/both.json')
await startDesk('/desk.json')
