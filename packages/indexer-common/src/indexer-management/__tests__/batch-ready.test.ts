import { createLogger, Logger, SubgraphDeploymentID } from '@graphprotocol/common-ts'
import { ActionManager } from '../actions'
import { Action } from '../models'
import { AllocationManagementMode } from '../../types'
import { Allocation } from '../../allocations'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const __LOG_LEVEL__: any

const deploymentA = new SubgraphDeploymentID(
  'QmXZiV6S13ha6QXq4dmaM3TB4CHcDxBMvGexSNu9Kc28EH',
)
const deploymentB = new SubgraphDeploymentID(
  'QmRhH2nhNibDVPZmYqq3TUZZARZ77vgjYCvPNiGBCogtgM',
)

const currentEpoch = 100
const maxAllocationDuration = 28

const allocation = (
  id: string,
  deployment: SubgraphDeploymentID,
  createdAtEpoch: number,
): Allocation =>
  ({
    id,
    createdAtEpoch,
    subgraphDeployment: { id: deployment },
  }) as unknown as Allocation

// Only the pieces of the network that batchReady reads are stubbed. Auto mode with a
// minimum batch size of 5 means a single action can only run when one of the allocations
// it affects is expiring.
const buildNetwork = (allocations: Allocation[]) => ({
  specification: {
    indexerOptions: {
      allocationManagementMode: AllocationManagementMode.AUTO,
      autoAllocationMinBatchSize: 5,
    },
  },
  networkMonitor: {
    allocations: jest.fn().mockResolvedValue(allocations),
    maxAllocationDuration: jest.fn().mockResolvedValue(maxAllocationDuration),
    currentEpochNumber: jest.fn().mockResolvedValue(currentEpoch),
  },
})

const actions = [
  { deploymentID: deploymentA.ipfsHash },
  { deploymentID: deploymentB.ipfsHash },
] as unknown as Action[]

describe('ActionManager.batchReady in auto mode', () => {
  let logger: Logger
  let manager: ActionManager

  beforeAll(() => {
    logger = createLogger({
      name: 'batch-ready-test',
      async: false,
      level: __LOG_LEVEL__ ?? 'error',
    })
    manager = Object.create(ActionManager.prototype)
  })

  const batchReady = (network: ReturnType<typeof buildNetwork>): Promise<boolean> =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (manager as any).batchReady(actions, network, logger)

  it('is ready when an allocation other than the lowest-id one is expiring', async () => {
    // The network monitor returns allocations ordered by id, not by age. The young
    // allocation has the lowest id, the expired one comes second.
    const network = buildNetwork([
      allocation('0x0000000000000000000000000000000000000001', deploymentA, 95),
      allocation('0x0000000000000000000000000000000000000002', deploymentB, 50),
    ])

    await expect(batchReady(network)).resolves.toBe(true)
  })

  it('is not ready when no affected allocation is expiring', async () => {
    const network = buildNetwork([
      allocation('0x0000000000000000000000000000000000000001', deploymentA, 95),
      allocation('0x0000000000000000000000000000000000000002', deploymentB, 90),
    ])

    await expect(batchReady(network)).resolves.toBe(false)
  })
})
