import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { test } from 'node:test'
import { invitationPage } from '../apps/web/server/phone/proxy.ts'

test('the private invitation admits the narrow fixture image without opening a general image proxy', async t => {
  const listen = async (server: Server) => {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())))
    const address = server.address()
    assert(address && typeof address === 'object')
    return address.port
  }
  const upstream = await listen(createServer((req, res) => res.writeHead(200).end(req.url)))
  const phone = await listen(createServer((req, res) => { void invitationPage(req, res, upstream) }))
  const path = '/_next/image?url=%2F_next%2Fstatic%2Fmedia%2Friverside.a123.png&w=384&q=75'
  const read = (asset: string) => fetch(`http://127.0.0.1:${phone}${asset}`)
  for (const width of [384, 640, 828, 1200]) {
    const asset = path.replace('384', String(width))
    assert.equal(await (await read(asset)).text(), asset)
  }
  for (const asset of [path.replace('384', '385'), path.replace('riverside', 'other'), `${path}&extra=1`])
    assert.equal((await read(asset)).status, 404)
})
