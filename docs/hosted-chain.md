# Hosted signer testnet reader

Run the reader beside the [Rust guest signer](../apps/hosted-client/src/rpc.rs) on the same private host with Node.js 24.

```sh
node apps/web/server/hosted/chain.ts
```

Set the signer’s numeric `chain` port to `18476`. Keep its registration and tenant RPC ports separate. The reader accepts JSON-RPC 2.0 POST requests with numeric ID 1 at `http://127.0.0.1:18476/`. It has no credentials. Other local processes can access it. Keep it off public reverse proxies.

The reader contacts only [the pinned CKB testnet endpoint](https://testnet.ckbapp.dev/) and refuses redirects. It checks the genesis hash on every read, requires a tip within three minutes for other results and rejects median times more than fifteen minutes from the local clock. Keep the host clock accurate.

| Method | Accepted parameters |
| --- | --- |
| `get_block_hash` | Genesis only, `["0x0"]` |
| `get_tip_header` | Empty array |
| `get_live_cell` | Transaction outpoint with a 32-byte hash and a hex output index, then `true` |
| `get_block_median_time` | One 32-byte block hash |

The [reader](../apps/web/server/hosted/chain.ts) filters responses to the fields used by the signer. It refuses browser requests, wallet commands, batches and writes. Up to four requests can run at once. Each has a 15-second upstream deadline and a 512 KiB limit per reply. The upstream can see the requested outpoints. Its responses are trusted for these reads. The proxy does not independently verify consensus, commitment lineage or maturity.

Run `node --test tests/hosted-chain.test.ts` for a loopback check with simulated upstream responses. It needs no hosted node, wallet or chain connection.
