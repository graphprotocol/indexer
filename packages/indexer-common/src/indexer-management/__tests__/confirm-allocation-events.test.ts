import {
  createLogger,
  formatGRT,
  Logger,
  parseGRT,
  SubgraphDeploymentID,
} from '@graphprotocol/common-ts'
import { connectSubgraphService } from '@graphprotocol/toolshed/deployments'
import { getAddress, TransactionReceipt, Wallet } from 'ethers'
import { AllocationManager } from '../allocations'
import { TransactionManager } from '../../transactions'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const __LOG_LEVEL__: any

const indexer = '0x0000000000000000000000000000000000000001'
const protocolNetwork = 'eip155:42161'

const deploymentA = new SubgraphDeploymentID(
  'QmXZiV6S13ha6QXq4dmaM3TB4CHcDxBMvGexSNu9Kc28EH',
)
const deploymentB = new SubgraphDeploymentID(
  'QmRhH2nhNibDVPZmYqq3TUZZARZ77vgjYCvPNiGBCogtgM',
)
const allocationA = '0x000000000000000000000000000000000000000A'
const allocationB = '0x000000000000000000000000000000000000000b'
const tokensA = parseGRT('1000')
const tokensB = parseGRT('2500')

// The real SubgraphService contract, only used to encode and decode event logs. The
// wallet has no provider, so nothing goes over the network.
const { SubgraphService } = connectSubgraphService(42161, Wallet.createRandom())

const eventLog = (name: string, args: unknown[]) => {
  const { data, topics } = SubgraphService.interface.encodeEventLog(name, args)
  return { address: SubgraphService.target, data, topics }
}

// One multicall that creates an allocation for deployment A and then one for deployment B
const allocationCreatedLogs = [
  eventLog('AllocationCreated', [indexer, allocationA, deploymentA.bytes32, tokensA, 7]),
  eventLog('AllocationCreated', [indexer, allocationB, deploymentB.bytes32, tokensB, 7]),
]

const receipt = (logs: ReturnType<typeof eventLog>[]): TransactionReceipt =>
  ({
    to: SubgraphService.target,
    hash: '0x1234',
    logs,
  }) as unknown as TransactionReceipt

// Only the parts of the network read while confirming are stubbed. Event decoding uses the
// real TransactionManager.findEvent and the real SubgraphService interface.
const buildManager = (logger: Logger): AllocationManager => {
  const network = {
    specification: {
      networkIdentifier: protocolNetwork,
      indexerOptions: { address: indexer },
    },
    contracts: {
      SubgraphService,
    },
    transactionManager: Object.create(TransactionManager.prototype),
  }
  const manager = new AllocationManager(
    logger,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    {} as any,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    {} as any,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    network as any,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    {} as any,
  )
  // Skip the indexing rule upsert, it needs a database
  jest.spyOn(manager, 'matchingRuleExists').mockResolvedValue(true)
  return manager
}

describe('Horizon allocation confirmation with several allocations in one receipt', () => {
  let logger: Logger

  beforeAll(() => {
    logger = createLogger({
      name: 'confirm-allocation-events-test',
      async: false,
      level: __LOG_LEVEL__ ?? 'error',
    })
  })

  it('confirmAllocate reports the allocation created for its own deployment', async () => {
    const manager = buildManager(logger)

    const result = await manager.confirmAllocate(
      2,
      deploymentB.ipfsHash,
      formatGRT(tokensB),
      receipt(allocationCreatedLogs),
    )

    expect(result.allocation).toEqual(getAddress(allocationB))
  })
})
