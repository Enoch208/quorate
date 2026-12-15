export type Transfer = { from: string; to: string; amount: bigint; hash: string }

export type Observation = {
  status: 'open' | 'pending' | 'held' | 'paid' | 'released' | 'unknown'
  sender: string
  receiver: string
  fee: bigint
  marginMs?: number
  inactive?: true
}

export type FiberPort = {
  ready(from: string, to: string, amount: bigint): Promise<void>
  offer?(t: Transfer): Promise<string>
  invoice(t: Transfer, preimage?: string): Promise<string>
  send(t: Transfer, address: string, authorise?: () => Promise<void>): Promise<void>
  observe(t: Transfer): Promise<Observation>
  settle(t: Transfer, secret: string): Promise<void>
  cancel(t: Transfer): Promise<void>
}
