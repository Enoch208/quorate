import type { NextRequest } from 'next/server'
import { gamesApi } from '../../../../server/games-api'

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  return gamesApi(request, id)
}

export const POST = GET
