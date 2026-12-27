import {
  createLogger,
  Logger,
  mutable,
  SubgraphDeploymentID,
} from '@graphprotocol/common-ts'
import { ActionManager } from '../actions'
import { IndexerManagementModels } from '../models'
import { RulesManager } from '../rules'
import { ActionStatus } from '../../actions'
import { AllocationManagementMode } from '../../types'
import { MultiNetworks } from '../../multi-networks'
import { Network } from '../../network'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const __LOG_LEVEL__: any

const PASS_INTERVAL = 30_000
const networkIdentifier = 'eip155:42161'
const deployment = new SubgraphDeploymentID(
  'QmXZiV6S13ha6QXq4dmaM3TB4CHcDxBMvGexSNu9Kc28EH',
)

let logger: Logger

beforeAll(() => {
  logger = createLogger({
    name: 'monitor-loops-test',
    async: false,
    level: __LOG_LEVEL__ ?? 'error',
  })
})

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

const buildNetworks = (network: unknown) =>
  new MultiNetworks([network as Network], (n) => n.specification.networkIdentifier)

describe('ActionManager.monitorQueue', () => {
  // The approved action never changes, only the state of the network around it does. Auto
  // mode with a minimum batch size of 5 means the action can only run when the allocation it
  // affects is expiring.
  const startQueueMonitor = async (autoAllocationMinBatchSize = 1) => {
    const network = {
      specification: {
        networkIdentifier,
        indexerOptions: {
          address: '0x0000000000000000000000000000000000000001',
          allocationManagementMode: AllocationManagementMode.AUTO,
          autoAllocationMinBatchSize,
        },
      },
      transactionManager: { wallet: { address: '0x02' } },
      networkMonitor: {
        allocations: jest
          .fn()
          .mockResolvedValue([
            { id: '0x03', createdAtEpoch: 90, subgraphDeployment: { id: deployment } },
          ]),
        maxAllocationDuration: jest.fn().mockResolvedValue(28),
        currentEpochNumber: jest.fn().mockResolvedValue(100),
      },
      paused: mutable(false),
      isOperator: mutable(true),
    }
    const manager: ActionManager = Object.create(ActionManager.prototype)
    manager.logger = logger
    manager.multiNetworks = buildNetworks(network)
    manager.models = {
      Action: {
        findAll: jest.fn(async () => [
          {
            id: 1,
            status: ActionStatus.APPROVED,
            deploymentID: deployment.ipfsHash,
            protocolNetwork: networkIdentifier,
          },
        ]),
      },
    } as unknown as IndexerManagementModels
    const execute = jest.spyOn(manager, 'executeApprovedActions').mockResolvedValue([])
    return { network, manager, execute }
  }

  test('executes approved actions after a pass failed', async () => {
    const { network, manager, execute } = await startQueueMonitor()
    network.networkMonitor.allocations.mockRejectedValueOnce(new Error('timeout'))

    await manager.monitorQueue()
    await jest.advanceTimersByTimeAsync(0)
    expect(network.networkMonitor.allocations).toHaveBeenCalledTimes(1)
    expect(execute).not.toHaveBeenCalled()

    await jest.advanceTimersByTimeAsync(PASS_INTERVAL)
    expect(execute).toHaveBeenCalledTimes(1)
  })

  test('executes approved actions once the network resumes', async () => {
    const { network, manager, execute } = await startQueueMonitor()
    network.paused.push(true)

    await manager.monitorQueue()
    await jest.advanceTimersByTimeAsync(PASS_INTERVAL)
    expect(execute).not.toHaveBeenCalled()

    network.paused.push(false)
    await jest.advanceTimersByTimeAsync(PASS_INTERVAL)
    expect(execute).toHaveBeenCalledTimes(1)
  })

  test('executes a small batch once an affected allocation is expiring', async () => {
    const { network, manager, execute } = await startQueueMonitor(5)

    await manager.monitorQueue()
    await jest.advanceTimersByTimeAsync(PASS_INTERVAL)
    expect(execute).not.toHaveBeenCalled()

    network.networkMonitor.currentEpochNumber.mockResolvedValue(118)
    await jest.advanceTimersByTimeAsync(PASS_INTERVAL)
    expect(execute).toHaveBeenCalledTimes(1)
  })
})

describe('RulesManager.monitorRules', () => {
  test('evaluates changed rules after a failed evaluation', async () => {
    const maxAllocationDuration = jest
      .fn()
      .mockResolvedValue(28)
      .mockRejectedValueOnce(new Error('timeout'))
    const rule = {
      identifier: 'global',
      identifierType: 'group',
      protocolNetwork: networkIdentifier,
      allocationLifetime: 10,
      mergeGlobal: () => rule,
    }
    const findAll = jest.fn(async () => [{ ...rule, mergeGlobal: () => ({ ...rule }) }])
    const manager: RulesManager = Object.create(RulesManager.prototype)
    manager.logger = logger
    manager.multiNetworks = buildNetworks({
      specification: { networkIdentifier },
      networkMonitor: { maxAllocationDuration },
    })
    manager.models = { IndexingRule: { findAll } } as unknown as IndexerManagementModels

    await manager.monitorRules()
    await jest.advanceTimersByTimeAsync(0)
    expect(maxAllocationDuration).toHaveBeenCalledTimes(1)

    rule.allocationLifetime = 20
    await jest.advanceTimersByTimeAsync(PASS_INTERVAL)
    expect(maxAllocationDuration).toHaveBeenCalledTimes(2)
  })
})
