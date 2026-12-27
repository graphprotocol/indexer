import { createLogger } from '@graphprotocol/common-ts'
import {
  AllocationManagementMode,
  DeploymentManagementMode,
} from '@graphprotocol/indexer-common'
import { Agent } from '../agent'
import { AgentConfigs } from '../types'

const networkIdentifier = 'eip155:42161'
const pollingInterval = 1_000
const reconcileInterval = pollingInterval * 5

// Only the pieces the reconciliation loop reads are stubbed. The loop itself, its timers
// and the eventuals behind it are the real ones.
const buildAgent = (currentEpochNumberWithProvenance: jest.Mock) => {
  const specification = {
    networkIdentifier,
    indexerOptions: {
      allocationManagementMode: AllocationManagementMode.AUTO,
      enableDips: false,
      poiDisputableEpochs: 1,
    },
  }
  const agent = new Agent({
    logger: createLogger({
      name: 'reconciliation-loop-test',
      async: false,
      level: 'fatal',
    }),
    metrics: {},
    graphNode: {
      subgraphDeploymentsAssignments: jest.fn().mockResolvedValue([]),
    },
    indexerManagement: {},
    networks: [
      {
        specification,
        networkMonitor: {
          currentEpochNumber: jest.fn().mockResolvedValue(100),
          currentEpochNumberWithProvenance,
          maxAllocationDuration: jest.fn().mockResolvedValue(28),
          subgraphs: jest.fn().mockResolvedValue([]),
          subgraphDeployments: jest.fn().mockResolvedValue([]),
          allocations: jest.fn().mockResolvedValue([]),
          recentlyClosedAllocations: jest.fn().mockResolvedValue([]),
          disputableAllocations: jest.fn().mockResolvedValue([]),
        },
      },
    ],
    operators: [
      {
        specification,
        indexingRules: jest.fn().mockResolvedValue([]),
        fetchPOIDisputes: jest.fn().mockResolvedValue([]),
      },
    ],
    offchainSubgraphs: [],
    deploymentManagement: DeploymentManagementMode.AUTO,
    pollingInterval,
  } as unknown as AgentConfigs)
  jest.spyOn(agent, 'reconcileDeployments').mockResolvedValue()
  jest.spyOn(agent, 'reconcileActions').mockResolvedValue()
  return agent
}

describe('Agent.reconciliationLoop', () => {
  const unhandledRejection = jest.fn()

  beforeEach(() => {
    jest.useFakeTimers()
    // The agent only logs unhandled rejections, see `run` in commands/start.ts
    process.on('unhandledRejection', unhandledRejection)
  })

  afterEach(() => {
    process.off('unhandledRejection', unhandledRejection)
    jest.useRealTimers()
  })

  test('keeps reconciling after the epoch could not be read', async () => {
    const epoch = jest
      .fn()
      .mockResolvedValue({ epoch: 101, readAtBlock: 2 })
      .mockRejectedValueOnce(new Error('could not detect network'))
    const agent = buildAgent(epoch)

    agent.reconciliationLoop()
    await jest.advanceTimersByTimeAsync(0)
    expect(epoch).toHaveBeenCalledTimes(1)
    expect(agent.reconcileActions).not.toHaveBeenCalled()

    await jest.advanceTimersByTimeAsync(reconcileInterval * 3)
    expect(agent.reconcileActions).toHaveBeenCalledWith(
      { [networkIdentifier]: [] },
      { [networkIdentifier]: 101 },
      { [networkIdentifier]: 28 },
    )
    expect(unhandledRejection).not.toHaveBeenCalled()
  })
})
