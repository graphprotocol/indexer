import {
  createLogger,
  formatGRT,
  Logger,
  parseGRT,
  SubgraphDeploymentID,
} from '@graphprotocol/common-ts'
import { connectSubgraphService } from '@graphprotocol/toolshed/deployments'
import { getAddress, TransactionReceipt, Wallet } from 'ethers'
import { ActionTransactionRequest, AllocationManager } from '../allocations'
import { TransactionManager } from '../../transactions'
import { ActionType } from '../../actions'
import { IndexerErrorCode } from '../../errors'
import { Action } from '../models'
import { ExecuteActionResult } from '../types'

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
const allocationC = '0x000000000000000000000000000000000000000C'
const tokens = parseGRT('1000')

// The real SubgraphService contract, only used to encode and decode event logs. The
// wallet has no provider, so nothing goes over the network.
const { SubgraphService } = connectSubgraphService(42161, Wallet.createRandom())

const allocationCreated = (allocationID: string, deployment: SubgraphDeploymentID) => {
  const { data, topics } = SubgraphService.interface.encodeEventLog('AllocationCreated', [
    indexer,
    allocationID,
    deployment.bytes32,
    tokens,
    7,
  ])
  return { address: SubgraphService.target, data, topics }
}

const receipt = (logs: ReturnType<typeof allocationCreated>[]): TransactionReceipt =>
  ({
    to: SubgraphService.target,
    hash: '0x1234',
    logs,
  }) as unknown as TransactionReceipt

const allocateAction = (id: number, deployment: SubgraphDeploymentID): Action =>
  ({
    id,
    type: ActionType.ALLOCATE,
    deploymentID: deployment.ipfsHash,
    amount: formatGRT(tokens),
    protocolNetwork,
  }) as unknown as Action

// What preparing an allocate action hands on to confirmation. The call data is not read
// when confirming, only the action and the allocation ID picked for it.
const prepared = (actionID: number, allocationID?: string): ActionTransactionRequest =>
  ({
    actionID,
    protocolNetwork,
    allocationID,
    to: SubgraphService.target,
    data: '0x',
  }) as ActionTransactionRequest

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

// Record the batch receipt against each prepared request, then confirm every action,
// as executing a batch does after the multicall is mined
const confirmBatch = (
  manager: AllocationManager,
  actions: Action[],
  requests: ActionTransactionRequest[],
  batchReceipt: TransactionReceipt,
) => {
  const actionResults: ExecuteActionResult[] = []
  manager.processActionResults(actionResults, requests, batchReceipt)
  return manager.confirmTransactions(actionResults, actions)
}

describe('Confirming allocate actions from one batch receipt', () => {
  let logger: Logger

  beforeAll(() => {
    logger = createLogger({
      name: 'confirm-allocation-events-test',
      async: false,
      level: __LOG_LEVEL__ ?? 'error',
    })
  })

  it('gives each action the allocation it prepared', async () => {
    const results = await confirmBatch(
      buildManager(logger),
      [allocateAction(1, deploymentA), allocateAction(2, deploymentB)],
      [prepared(1, allocationA), prepared(2, allocationB)],
      receipt([
        allocationCreated(allocationA, deploymentA),
        allocationCreated(allocationB, deploymentB),
      ]),
    )

    expect(results).toEqual([
      expect.objectContaining({ actionID: 1, allocation: getAddress(allocationA) }),
      expect.objectContaining({ actionID: 2, allocation: getAddress(allocationB) }),
    ])
  })

  it('tells apart 2 new allocations to the same deployment', async () => {
    const results = await confirmBatch(
      buildManager(logger),
      [allocateAction(1, deploymentA), allocateAction(2, deploymentA)],
      [prepared(1, allocationA), prepared(2, allocationB)],
      receipt([
        allocationCreated(allocationA, deploymentA),
        allocationCreated(allocationB, deploymentA),
      ]),
    )

    expect(results).toEqual([
      expect.objectContaining({ actionID: 1, allocation: getAddress(allocationA) }),
      expect.objectContaining({ actionID: 2, allocation: getAddress(allocationB) }),
    ])
  })

  it('fails the action when the receipt has no event for its allocation', async () => {
    const results = await confirmBatch(
      buildManager(logger),
      [allocateAction(1, deploymentA)],
      [prepared(1, allocationC)],
      receipt([allocationCreated(allocationA, deploymentA)]),
    )

    expect(results).toEqual([
      expect.objectContaining({ actionID: 1, failureReason: IndexerErrorCode.IE014 }),
    ])
  })

  it('fails the action when no allocation ID was prepared for it', async () => {
    const results = await confirmBatch(
      buildManager(logger),
      [allocateAction(1, deploymentA)],
      [prepared(1)],
      receipt([allocationCreated(allocationA, deploymentA)]),
    )

    expect(results).toEqual([
      expect.objectContaining({
        actionID: 1,
        failureReason: expect.stringContaining('no prepared allocation ID'),
      }),
    ])
  })
})
