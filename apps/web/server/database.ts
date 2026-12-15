import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { GameView } from '../lib/games'
import { GameError, gameAction, gameData } from './inputs'
import { act, close, create, type Game, view } from './roster'

let database: DatabaseSync | undefined

function open() {
  if (database) return database
  const directory = join(process.cwd(), '.data')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  database = initialize(new DatabaseSync(join(directory, 'games.sqlite'), { timeout: 3000 }))
  return database
}

export function initialize(db: DatabaseSync) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS games (
      id TEXT PRIMARY KEY, data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS members (
      actor TEXT NOT NULL, game TEXT NOT NULL REFERENCES games(id),
      PRIMARY KEY (actor, game)
    );
    CREATE INDEX IF NOT EXISTS by_game ON members(game);
    CREATE TABLE IF NOT EXISTS requests (
      actor TEXT NOT NULL, key TEXT NOT NULL, signature TEXT NOT NULL, game TEXT NOT NULL REFERENCES games(id),
      PRIMARY KEY (actor, key)
    );
  `)
  return db
}

function save(db: DatabaseSync, game: Game) {
  const data = JSON.stringify(game, (_, value) => typeof value === 'bigint' ? value.toString() : value)
  db.prepare('INSERT INTO games VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data').run(game.id, data)
  db.prepare('DELETE FROM members WHERE game = ?').run(game.id)
  const member = db.prepare('INSERT INTO members VALUES (?, ?)')
  const members = new Set([game.owner, ...game.players.map(p => p.actor)])
  for (const actor of members) {
    if (!actor.startsWith('demo-')) member.run(actor, game.id)
  }
}

function load(db: DatabaseSync, id: string, now: number): Game {
  const row = db.prepare('SELECT data FROM games WHERE id = ?').get(id)
  if (typeof row?.data !== 'string') {
    throw new GameError(404, 'UNKNOWN_GAME', 'We couldn’t find this game. Ask the captain for a new link.')
  }
  const game: Game = JSON.parse(row.data, (key, value) =>
    key === 'limit' || key === 'paid' || key === 'received' ? BigInt(value) : value)
  if (game.state === 'open' && Date.parse(game.deadline) <= now) {
    close(game)
    save(db, game)
  }
  return game
}

export function session(token: string | undefined) {
  const secret = token && /^[a-f0-9]{64}$/.test(token) ? token : randomBytes(32).toString('hex')
  return { secret, actor: createHash('sha256').update(secret).digest('hex') }
}

type Query = {
  id?: string
  actor: string
  input?: Record<string, unknown>
  key: string | null
  expected: string | null
}

function run(db: DatabaseSync, query: Query, now: number): GameView | GameView[] {
  const { actor, id, input, key, expected } = query
  if (!input) {
    if (id) return view(load(db, id, now), actor)
    const rows = db.prepare('SELECT game FROM members WHERE actor = ?').all(actor)
    return rows.map(row => view(load(db, String(row.game), now), actor))
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
  }
  const fields = Object.keys(input).sort().map(field => [field, input[field]])
  const signature = createHash('sha256').update(JSON.stringify([id, fields])).digest('hex')
  if (key) {
    const prior = db.prepare('SELECT signature, game FROM requests WHERE actor = ? AND key = ?').get(actor, key)
    if (prior) {
      if (prior.signature !== signature) throw new GameError(409, 'REUSED_KEY', 'This request has changed. Try again.')
      return view(load(db, String(prior.game), now), actor)
    }
  }
  const game = id ? load(db, id, now) : create(gameData(input, now), actor)
  if (id) {
    const tag = expected?.replace(/^"([^"]+)"$/, '$1')
    if (tag != null && tag !== game.state && tag !== view(game, actor).version) {
      throw new GameError(409, 'GAME_CHANGED', 'The booking changed. Refresh and check the new price.')
    }
    act(game, actor, gameAction(input), now)
  }
  save(db, game)
  if (key) db.prepare('INSERT INTO requests VALUES (?, ?, ?, ?)').run(actor, key, signature, game.id)
  return view(game, actor)
}

export function execute(query: Query, db = open(), clock = Date.now) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = run(db, query, clock())
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
