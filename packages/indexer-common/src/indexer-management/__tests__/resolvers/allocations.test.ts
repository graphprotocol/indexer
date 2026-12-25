import { createLogger, Logger, SubgraphDeploymentID } from '@graphprotocol/common-ts'
import {
  ActionManager,
  Allocation,
  GraphNode,
  MultiNetworks,
  Network,
  RulesManager,
} from '@graphprotocol/indexer-common'
import { ZeroAddress } from 'ethers'
import gql from 'graphql-tag'
import { createIndexerManagementClient, IndexerManagementClient } from '../../client'
import { NetworkMonitor } from '../../monitor'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const __LOG_LEVEL__: any

const protocolNetwork = 'eip155:421614'
const indexer = '0x0000000000000000000000000000000000000001'
const allocationID = '0x000000000000000000000000000000000000000A'
const epochStartBlock = { number: 1000, hash: `0x${'11'.repeat(32)}` }
const generatedPOI = `0x${'aa'.repeat(32)}`
const generatedPublicPOI = `0x${'bb'.repeat(32)}`

const allocation = {
  id: allocationID,
  indexer,
  subgraphDeployment: {
    id: new SubgraphDeploymentID('QmXZiV6S13ha6QXq4dmaM3TB4CHcDxBMvGexSNu9Kc28EH'),
  },
} as unknown as Allocation

const CLOSE_ALLOCATION = gql`
  mutation closeAllocation(
    $allocation: String!
    $poi: String
    $blockNumber: Int
    $publicPOI: String
    $force: Boolean
    $protocolNetwork: String!
  ) {
    closeAllocation(
      allocation: $allocation
      poi: $poi
      blockNumber: $blockNumber
      publicPOI: $publicPOI
      force: $force
      protocolNetwork: $protocolNetwork
    ) {
      allocation
    }
  }
`

const PRESENT_POI = gql`
  mutation presentPOI(
    $allocation: String!
    $poi: String
    $blockNumber: Int
    $publicPOI: String
    $force: Boolean
    $protocolNetwork: String!
  ) {
    presentPOI(
      allocation: $allocation
      poi: $poi
      blockNumber: $blockNumber
      publicPOI: $publicPOI
      force: $force
      protocolNetwork: $protocolNetwork
    ) {
      allocation
    }
  }
`

describe.each([
  ['closeAllocation', CLOSE_ALLOCATION],
  ['presentPOI', PRESENT_POI],
])('%s POI arguments', (_, mutation) => {
  let logger: Logger
  let client: IndexerManagementClient
  let resolvePOI: jest.SpyInstance

  beforeAll(() => {
    logger = createLogger({
      name: 'allocation-resolvers-test',
      async: false,
      level: __LOG_LEVEL__ ?? 'error',
    })
  })

  beforeEach(async () => {
    const graphNode = {
      subgraphFeatures: async () => ({ network: 'arbitrum-sepolia' }),
      proofOfIndexing: async (
        _deployment: SubgraphDeploymentID,
        _block: unknown,
        indexerAddress: string,
      ) => (indexerAddress === ZeroAddress ? generatedPublicPOI : generatedPOI),
      blockHashFromNumber: async () => epochStartBlock.hash,
      indexingStatus: async () => [],
    } as unknown as GraphNode

    const networkMonitor = new NetworkMonitor(
      protocolNetwork,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      {} as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { address: indexer } as any,
      logger,
      graphNode,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      {} as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      {} as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      {} as any,
    )
    jest.spyOn(networkMonitor, 'allocation').mockResolvedValue(allocation)
    jest.spyOn(networkMonitor, 'hasCollectableDipsAgreement').mockResolvedValue(false)
    jest.spyOn(networkMonitor, 'fetchPOIBlockPointer').mockResolvedValue(epochStartBlock)
    resolvePOI = jest.spyOn(networkMonitor, 'resolvePOI')

    const network = {
      networkMonitor,
      specification: {
        networkIdentifier: protocolNetwork,
        indexerOptions: { address: indexer },
      },
      contracts: {
        EpochManager: { currentEpoch: async () => 1n },
        // Already closed on chain, so the resolvers stop before sending a transaction
        SubgraphService: { getAllocation: async () => ({ closedAt: 1n }) },
      },
    } as unknown as Network

    // Both managers poll the database once created
    jest.spyOn(ActionManager, 'create').mockResolvedValue({} as ActionManager)
    jest.spyOn(RulesManager, 'create').mockResolvedValue({} as RulesManager)

    client = await createIndexerManagementClient({
      logger,
      graphNode,
      multiNetworks: new MultiNetworks([network], () => protocolNetwork),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      models: {} as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      defaults: {} as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      pendingRcaModel: {} as any,
    })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  const resolvedPOIData = async (args: Record<string, unknown>) => {
    const result = await client
      .mutation(mutation, {
        allocation: allocationID,
        force: true,
        protocolNetwork,
        ...args,
      })
      .toPromise()
    expect(result.error?.message).toContain('Allocation has already been closed')
    expect(resolvePOI).toHaveBeenCalledTimes(1)
    return await resolvePOI.mock.results[0].value
  }

  test.each([
    ['omitted', {}],
    ['undefined', { poi: undefined, blockNumber: undefined, publicPOI: undefined }],
    ['null', { poi: null, blockNumber: null, publicPOI: null }],
  ])('uses the generated values when they are %s', async (_, args) => {
    await expect(resolvedPOIData(args)).resolves.toMatchObject({
      poi: generatedPOI,
      blockNumber: epochStartBlock.number,
      publicPOI: generatedPublicPOI,
    })
  })

  test.each([900, 0])(
    'uses the given values with block number %d',
    async (blockNumber) => {
      const given = {
        poi: `0x${'cc'.repeat(32)}`,
        blockNumber,
        publicPOI: `0x${'dd'.repeat(32)}`,
      }
      await expect(resolvedPOIData(given)).resolves.toMatchObject(given)
    },
  )
})
