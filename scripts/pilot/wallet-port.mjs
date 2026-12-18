// Optional second TLS port for the existing domain. This container has no
// keys, HTTP routes, host filesystem access or access to the wallet network.
import { connect, createServer } from 'node:net'

const server = createServer(client => {
  const proxy = connect(8443, 'quorate-public-caddy')
  function close() {
    client.destroy()
    proxy.destroy()
  }
  client.on('error', close).on('close', close).setTimeout(90_000, close)
  proxy.on('error', close).on('close', close).setTimeout(90_000, close)
  client.pipe(proxy).pipe(client)
})
server.maxConnections = 180
server.listen(8443, '0.0.0.0')
