import axios from 'axios'
import { createLogger } from '@graphprotocol/common-ts'
import { AgentOptions, createNetworkSpecification } from '../commands/start'

// The settings an agent configured with flags needs, with DIPS left off
const baseArgv = {
  gatewayEndpoint: 'http://gateway.test',
  indexerAddress: '0x1111111111111111111111111111111111111111',
  mnemonic: 'test test test test test test test test test test test junk',
  publicIndexerUrl: 'http://indexer.test',
  networkSubgraphEndpoint: 'http://graph-node.test/subgraphs/network',
  epochSubgraphEndpoint: 'http://graph-node.test/subgraphs/epoch',
  networkProvider: 'http://rpc.test',
  subgraphMaxBlockDistance: 1000,
  subgraphFreshnessSleepMilliseconds: 5000,
}

const logger = createLogger({ name: 'test', async: false, level: 'error' })

const createSpec = (argv: Record<string, unknown>) =>
  createNetworkSpecification(argv as unknown as AgentOptions, logger)

describe('createNetworkSpecification', () => {
  beforeEach(() => {
    // The JSON-RPC provider answers with the Arbitrum Sepolia chain id
    jest
      .spyOn(axios, 'post')
      .mockResolvedValue({ status: 200, data: { result: '0x66eee' } })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('leaves the indexing payments subgraph out when neither of its flags is set', async () => {
    const spec = await createSpec(baseArgv)
    expect(spec.subgraphs.indexingPaymentsSubgraph).toBeUndefined()
  })

  test('keeps the indexing payments subgraph when only its endpoint is set', async () => {
    const url = 'http://graph-node.test/subgraphs/indexing-payments'
    const spec = await createSpec({
      ...baseArgv,
      indexingPaymentsSubgraphEndpoint: url,
    })
    expect(spec.subgraphs.indexingPaymentsSubgraph).toEqual({
      url,
      deployment: undefined,
    })
  })

  test('keeps the indexing payments subgraph when only its deployment is set', async () => {
    const deployment = 'QmTXzATwNfgGVukV1fX2T6xw9f6LAYRVWpsdXyRWzUR2H9'
    const spec = await createSpec({
      ...baseArgv,
      indexingPaymentsSubgraphDeployment: deployment,
    })
    expect(spec.subgraphs.indexingPaymentsSubgraph).toEqual({
      deployment,
      url: undefined,
    })
  })

  test('passes the payers trusted for early deploys through to the settings', async () => {
    const payer = '0xabcdef0000000000000000000000000000000001'
    const spec = await createSpec({
      ...baseArgv,
      dipsEarlyIndexingPayers: [payer],
    })
    expect(
      spec.indexerOptions.dipsEarlyIndexingPayers.map((p: string) =>
        p.toLowerCase(),
      ),
    ).toEqual([payer])
  })

  test('trusts no extra payers by default', async () => {
    const spec = await createSpec(baseArgv)
    expect(spec.indexerOptions.dipsEarlyIndexingPayers).toEqual([])
  })
})
