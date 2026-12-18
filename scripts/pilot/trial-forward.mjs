// TLS stays intact between the public proxy and the loopback-only team listener.
import { createServer, connect, isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'

const { TRIAL_BRIDGE: address, TRIAL_PROXY: proxy } = process.env
const privateV4 = ip => isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)
if (!privateV4(address) || !privateV4(proxy) || proxy === address ||
  !Object.values(networkInterfaces()).flat().some(iface => iface?.address === address))
  throw new Error('Check the private Docker network and the proxy address.')

const server = createServer({ pauseOnConnect: true }, client => {
  if (client.remoteAddress !== proxy) return client.destroy()
  const upstream = connect({ host: '127.0.0.1', port: 8755 }, () => client.resume())
  function close() {
    client.destroy()
    upstream.destroy()
  }
  client.on('error', close).on('close', close).setTimeout(60_000, close)
  upstream.on('error', close).on('close', close).setTimeout(60_000, close)
  client.pipe(upstream).pipe(client)
})
server.maxConnections = 120
server.listen(8757, address)
