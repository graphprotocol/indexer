import { createLogger, Logger } from '@graphprotocol/common-ts'
import { DocumentNode, print } from 'graphql'
import { NetworkMonitor } from '../monitor'
import { IndexerOptions } from '../../network-specification'
import { SubgraphClient } from '../../subgraph-client'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const __LOG_LEVEL__: any

const indexer = '0x0000000000000000000000000000000000000001'
const deploymentId = `0x${'ab'.repeat(32)}`
const MAX_QUERIES = 10

const allocationId = (n: number) => `0x${n.toString(16).padStart(40, '0')}`

const buildAllocations = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: allocationId(i + 1),
    isLegacy: false,
    indexer: { id: indexer },
    allocatedTokens: '1',
    createdAt: 0,
    createdAtEpoch: 1,
    closedAt: 0,
    closedAtEpoch: 95,
    createdAtBlockHash: '0x0',
    subgraphDeployment: {
      id: deploymentId,
      stakedTokens: '0',
      signalledTokens: '0',
      queryFeesAmount: '0',
    },
  }))

// Answers the allocations query like graph-node would: filter by `id_gt`, sort by
// id in the requested direction, then take `first` rows. Stops serving rows after
// MAX_QUERIES calls so a pager that never advances still terminates.
const fakeNetworkSubgraph = (allocations: ReturnType<typeof buildAllocations>) => {
  const checkedQuery = jest.fn(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async (query: DocumentNode, variables: Record<string, any>) => {
      if (checkedQuery.mock.calls.length > MAX_QUERIES) {
        return { data: { allocations: [] } }
      }
      const text = print(query)
      const direction = /orderDirection:\s*(asc|desc)/.exec(text)![1]
      const first = Number(/first:\s*(\d+)/.exec(text)![1])
      const page = allocations
        .filter((a) => a.id > variables.lastId)
        .sort((a, b) =>
          direction === 'asc' ? a.id.localeCompare(b.id) : b.id.localeCompare(a.id),
        )
        .slice(0, first)
      return { data: { allocations: page } }
    },
  )
  return { checkedQuery }
}

describe('NetworkMonitor.recentlyClosedAllocations', () => {
  let logger: Logger

  beforeAll(() => {
    logger = createLogger({
      name: 'recently-closed-allocations-test',
      async: false,
      level: __LOG_LEVEL__ ?? 'error',
    })
  })

  const buildMonitor = (networkSubgraph: ReturnType<typeof fakeNetworkSubgraph>) =>
    new NetworkMonitor(
      'eip155:421614',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      {} as any,
      { address: indexer } as IndexerOptions,
      logger,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      {} as any,
      networkSubgraph as unknown as SubgraphClient,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      {} as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      {} as any,
    )

  test('returns every allocation exactly once across pages', async () => {
    const networkSubgraph = fakeNetworkSubgraph(buildAllocations(2500))
    const monitor = buildMonitor(networkSubgraph)

    const result = await monitor.recentlyClosedAllocations(100, 10)

    // Three full or partial pages (1000, 1000, 500) and one empty page.
    expect(networkSubgraph.checkedQuery).toHaveBeenCalledTimes(4)
    expect(result).toHaveLength(2500)
    expect(new Set(result.map((a) => a.id.toLowerCase()))).toEqual(
      new Set(Array.from({ length: 2500 }, (_, i) => allocationId(i + 1))),
    )
  })

  test('handles a single partial page', async () => {
    const networkSubgraph = fakeNetworkSubgraph(buildAllocations(3))
    const monitor = buildMonitor(networkSubgraph)

    const result = await monitor.recentlyClosedAllocations(100, 10)

    expect(networkSubgraph.checkedQuery).toHaveBeenCalledTimes(2)
    expect(result.map((a) => a.id.toLowerCase())).toEqual([
      allocationId(1),
      allocationId(2),
      allocationId(3),
    ])
  })
})
