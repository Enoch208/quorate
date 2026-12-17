import { isIP } from 'node:net'
import { isPublicOrigin } from '../signer/request.ts'

export type Judge = { origin: string; dailyGames: number }

export function judgeConfig(value: unknown): Judge | undefined {
  if (value === undefined) return
  const fail = () => new Error('Choose a public HTTPS judge origin and a daily limit of 1 to 50 games.')
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 2 ||
    !('origin' in value) || !('dailyGames' in value)) throw fail()
  const { origin, dailyGames } = value
  if (!isPublicOrigin(origin) || typeof dailyGames !== 'number' ||
    !Number.isInteger(dailyGames) || dailyGames < 1 || dailyGames > 50) throw fail()
  const { hostname } = new URL(origin)
  if (isIP(hostname) || !/\.(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/.test(hostname) ||
    /(?:^|\.)(?:localhost|local|localdomain|internal|lan|home|arpa|onion|invalid|example|test|ts\.net)$/.test(hostname))
    throw fail()
  return { origin, dailyGames }
}
