import type { NextRequest } from 'next/server'
import { gamesApi } from '../../../server/games-api'

export function GET(request: NextRequest) {
  return gamesApi(request)
}

export const POST = GET
