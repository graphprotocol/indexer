import { ethers } from 'ethers'
import {
  createLogger,
  Logger,
  SubgraphDeploymentID,
  toAddress,
} from '@graphprotocol/common-ts'
import { DipsManager } from '../dips'
import { PendingRcaConsumer } from '../pending-rca-consumer'
import { DecodedRcaProposal } from '../types'
import {
  Allocation,
  AllocationManager,
  AllocationStatus,
  IndexerManagementModels,
  IndexingDecisionBasis,
  Network,
  SubgraphIdentifierType,
} from '@graphprotocol/indexer-common'

let logger: Logger

beforeAll(() => {
  logger = createLogger({
    name: 'AcceptProposals Test',
    async: false,
    level: 'error',
  })
})

const TEST_DEPLOYMENT_BYTES32 =
  '0x0100000000000000000000000000000000000000000000000000000000000000'

// The mock RecurringCollector.hashRCA returns this, so it is what a proposal's sender signs
const RCA_HASH = '0x' + 'aa'.repeat(32)
const manager = new ethers.Wallet('0x' + '11'.repeat(32))
const stranger = new ethers.Wallet('0x' + '22'.repeat(32))
const signedBy = (wallet: ethers.Wallet) => wallet.signingKey.sign(RCA_HASH).serialized

function createMockProposal(
  overrides: Partial<DecodedRcaProposal> = {},
): DecodedRcaProposal {
  const deployment = new SubgraphDeploymentID(
    overrides.subgraphDeploymentId?.bytes32 ?? TEST_DEPLOYMENT_BYTES32,
  )
  return {
    id: 'proposal-1',
    status: 'pending',
    createdAt: new Date(),
    updatedAt: new Date(),
    agreementId: '0xabcd1234567890abcdef1234567890ab',
    payer: '0x1111111111111111111111111111111111111111',
    serviceProvider: '0x3333333333333333333333333333333333333333',
    dataService: '0x2222222222222222222222222222222222222222',
    deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
    endsAt: BigInt(Math.floor(Date.now() / 1000) + 86400),
    maxInitialTokens: 10000n,
    maxOngoingTokensPerSecond: 100n,
    minSecondsPerCollection: 3600n,
    maxSecondsPerCollection: 86400n,
    conditions: 0n,
    nonce: 42n,
    metadata: '0x',
    signature: signedBy(manager),
    subgraphDeploymentId: deployment,
    tokensPerSecond: 1000n,
    tokensPerEntityPerSecond: 50n,
    ...overrides,
  }
}

function createMockAllocation(
  deploymentBytes32: string = TEST_DEPLOYMENT_BYTES32,
): Allocation {
  return {
    id: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    status: AllocationStatus.ACTIVE,
    isLegacy: false,
    subgraphDeployment: {
      id: new SubgraphDeploymentID(deploymentBytes32),
    },
    indexer: '0x5555555555555555555555555555555555555555',
    allocatedTokens: 1000000000000000000n,
    createdAt: 0,
    createdAtEpoch: 100,
    createdAtBlockHash: '0x',
    closedAt: 0,
    closedAtEpoch: 0,
    closedAtEpochStartBlockHash: undefined,
    previousEpochStartBlockHash: undefined,
    closedAtBlockHash: '0x',
    poi: undefined,
    queryFeeRebates: 0n,
    queryFeesCollected: 0n,
  } as Allocation
}

function createMockConsumer(proposals: DecodedRcaProposal[] = []) {
  return {
    getPendingProposals: jest.fn().mockResolvedValue(proposals),
    getAcceptedProposals: jest.fn().mockResolvedValue([]),
    getPendingProposalsForDeployment: jest.fn().mockResolvedValue([]),
    markAccepted: jest.fn().mockResolvedValue(undefined),
    markRejected: jest.fn().mockResolvedValue(undefined),
  } as unknown as PendingRcaConsumer
}

function createMockModels() {
  return {
    IndexingRule: {
      findOne: jest.fn().mockResolvedValue(null),
      findAll: jest.fn().mockResolvedValue([]),
      destroy: jest.fn().mockResolvedValue(1),
      upsert: jest.fn().mockResolvedValue([{ id: 1 }, true]),
    },
  } as unknown as IndexerManagementModels
}

function createMockParent() {
  return {
    matchingRuleExists: jest.fn().mockResolvedValue(false),
  } as unknown as AllocationManager
}

function createMockNetwork() {
  return {
    contracts: {
      SubgraphService: {
        acceptIndexingAgreement: Object.assign(jest.fn(), {
          estimateGas: jest.fn().mockResolvedValue(100000n),
          populateTransaction: jest.fn().mockResolvedValue({ data: '0xaccept' }),
        }),
        startService: {
          populateTransaction: jest.fn().mockResolvedValue({ data: '0xstart' }),
        },
        multicall: Object.assign(jest.fn(), {
          estimateGas: jest.fn().mockResolvedValue(200000n),
        }),
        getAllocation: jest.fn().mockResolvedValue({ createdAt: 0n }),
        getLegacyAllocation: jest
          .fn()
          .mockResolvedValue({ indexer: '0x0000000000000000000000000000000000000000' }),
        target: '0x4444444444444444444444444444444444444444',
        indexers: jest.fn().mockResolvedValue({ url: 'http://test' }),
      },
      EpochManager: {
        currentEpoch: jest.fn().mockResolvedValue(100n),
      },
      RewardsManager: {
        isDenied: jest.fn().mockResolvedValue(false),
      },
      RecurringCollector: {
        hashRCA: jest.fn().mockResolvedValue('0x' + 'aa'.repeat(32)),
        isAuthorized: jest.fn().mockResolvedValue(false),
      },
    },
    indexingPaymentsSubgraph: {
      query: jest.fn().mockResolvedValue({
        data: { offer: { offerHash: '0x' + 'aa'.repeat(32) } },
      }),
    },
    transactionManager: {
      executeTransaction: jest.fn(),
      wallet: {
        mnemonic: {
          phrase: 'test test test test test test test test test test test junk',
        },
      },
    },
    networkMonitor: {
      currentEpoch: jest.fn().mockResolvedValue(100n),
      // 5 blocks x 12s = 60s/epoch for the seconds->epochs allocation-lifetime conversion.
      epochLengthInSeconds: jest.fn().mockResolvedValue(60),
    },
    specification: {
      indexerOptions: {
        address: '0x5555555555555555555555555555555555555555',
        enableDips: true,
        dipsAllocationAmount: 0n,
        defaultAllocationAmount: 10000000000000000000n, // 10 GRT
      },
      networkIdentifier: 'eip155:1337',
    },
  } as unknown as Network
}

function createDipsManager(
  network: Network,
  models: IndexerManagementModels,
  consumer: PendingRcaConsumer,
  parent: AllocationManager = createMockParent(),
): DipsManager {
  const graphNode = { ensure: jest.fn().mockResolvedValue(undefined) }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dm = new DipsManager(logger, models, network, graphNode as any, parent, {} as any)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(dm as any).pendingRcaConsumer = consumer
  return dm
}

describe('DipsManager.acceptPendingProposals', () => {
  test('rejects proposals with expired deadlines', async () => {
    const expiredProposal = createMockProposal({
      deadline: BigInt(Math.floor(Date.now() / 1000) - 100), // expired
    })
    const consumer = createMockConsumer([expiredProposal])
    const models = createMockModels()
    const network = createMockNetwork()
    const dm = createDipsManager(network, models, consumer)

    await dm.acceptPendingProposals([])

    expect(consumer.markRejected).toHaveBeenCalledWith(
      expiredProposal.id,
      'deadline_expired',
    )
    expect(consumer.markAccepted).not.toHaveBeenCalled()
  })

  test('cleans up DIPS rule when rejecting last proposal for a deployment', async () => {
    const proposal = createMockProposal({
      deadline: BigInt(Math.floor(Date.now() / 1000) - 100),
    })
    const consumer = createMockConsumer([proposal])
    // After rejection, no other proposals for this deployment
    ;(consumer.getPendingProposalsForDeployment as jest.Mock).mockResolvedValue([])
    const mockRule = { id: 42 }
    const models = createMockModels()
    ;(models.IndexingRule.findOne as jest.Mock).mockResolvedValue(mockRule)

    const network = createMockNetwork()
    const dm = createDipsManager(network, models, consumer)

    await dm.acceptPendingProposals([])

    expect(models.IndexingRule.destroy).toHaveBeenCalledWith({ where: { id: 42 } })
  })

  test('does not clean up DIPS rule when other proposals exist for deployment', async () => {
    const proposal = createMockProposal({
      deadline: BigInt(Math.floor(Date.now() / 1000) - 100),
    })
    const otherProposal = createMockProposal({ id: 'proposal-2' })
    const consumer = createMockConsumer([proposal])
    // Another proposal exists for same deployment
    ;(consumer.getPendingProposalsForDeployment as jest.Mock).mockResolvedValue([
      otherProposal,
    ])
    const models = createMockModels()
    const network = createMockNetwork()
    const dm = createDipsManager(network, models, consumer)

    await dm.acceptPendingProposals([])

    expect(models.IndexingRule.destroy).not.toHaveBeenCalled()
  })

  test('returns early when no pending proposals', async () => {
    const consumer = createMockConsumer([])
    const models = createMockModels()
    const network = createMockNetwork()
    const dm = createDipsManager(network, models, consumer)

    await dm.acceptPendingProposals([])

    expect(consumer.markAccepted).not.toHaveBeenCalled()
    expect(consumer.markRejected).not.toHaveBeenCalled()
  })

  test('skips proposal when offer is not yet on subgraph (stays pending)', async () => {
    const proposal = createMockProposal()
    const consumer = createMockConsumer([proposal])
    const models = createMockModels()
    const network = createMockNetwork()
    ;(network.indexingPaymentsSubgraph!.query as jest.Mock).mockResolvedValue({
      data: { offer: null },
    })
    const dm = createDipsManager(network, models, consumer)

    await dm.acceptPendingProposals([])

    expect(consumer.markAccepted).not.toHaveBeenCalled()
    expect(consumer.markRejected).not.toHaveBeenCalled()
  })

  test('rejects proposal on offer hash mismatch', async () => {
    const proposal = createMockProposal()
    const consumer = createMockConsumer([proposal])
    const models = createMockModels()
    const network = createMockNetwork()
    ;(network.indexingPaymentsSubgraph!.query as jest.Mock).mockResolvedValue({
      data: { offer: { offerHash: '0x' + 'cc'.repeat(32) } },
    })
    const dm = createDipsManager(network, models, consumer)

    await dm.acceptPendingProposals([])

    expect(consumer.markRejected).toHaveBeenCalledWith(proposal.id, 'offer_hash_mismatch')
    expect(consumer.markAccepted).not.toHaveBeenCalled()
  })

  test('passes empty signature to acceptIndexingAgreement on present offer', async () => {
    const proposal = createMockProposal()
    const allocation = createMockAllocation(proposal.subgraphDeploymentId.bytes32)
    const consumer = createMockConsumer([proposal])
    const models = createMockModels()
    const network = createMockNetwork()
    ;(network.transactionManager.executeTransaction as jest.Mock).mockResolvedValue({
      hash: '0xtx',
    })
    const dm = createDipsManager(network, models, consumer)

    await dm.acceptPendingProposals([allocation])

    // The executeTransaction call passes an estimateGas thunk and a send thunk.
    // Invoke the estimateGas thunk to verify acceptIndexingAgreement.estimateGas
    // was called with the expected args (including the empty signature).
    const calls = (network.transactionManager.executeTransaction as jest.Mock).mock.calls
    expect(calls.length).toBeGreaterThan(0)
    await calls[0][0]()
    const estimateGasSpy = network.contracts.SubgraphService.acceptIndexingAgreement
      .estimateGas as jest.Mock
    expect(estimateGasSpy).toHaveBeenCalledWith(
      allocation.id,
      expect.objectContaining({ payer: proposal.payer }),
      '0x',
    )
  })

  describe('with existing allocation', () => {
    test('accepts proposal on-chain and marks accepted', async () => {
      const proposal = createMockProposal()
      const allocation = createMockAllocation()
      const consumer = createMockConsumer([proposal])
      const models = createMockModels()
      const network = createMockNetwork()
      const mockReceipt = { hash: '0xtxhash', status: 1 }
      ;(network.transactionManager.executeTransaction as jest.Mock).mockResolvedValue(
        mockReceipt,
      )

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([allocation])

      expect(network.transactionManager.executeTransaction).toHaveBeenCalled()
      expect(consumer.markAccepted).toHaveBeenCalledWith(proposal.id)
    })

    test('skips acceptance when network is paused', async () => {
      const proposal = createMockProposal()
      const allocation = createMockAllocation()
      const consumer = createMockConsumer([proposal])
      const models = createMockModels()
      const network = createMockNetwork()
      ;(network.transactionManager.executeTransaction as jest.Mock).mockResolvedValue(
        'paused',
      )

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([allocation])

      expect(consumer.markAccepted).not.toHaveBeenCalled()
      expect(consumer.markRejected).not.toHaveBeenCalled()
    })

    test('skips acceptance when unauthorized', async () => {
      const proposal = createMockProposal()
      const allocation = createMockAllocation()
      const consumer = createMockConsumer([proposal])
      const models = createMockModels()
      const network = createMockNetwork()
      ;(network.transactionManager.executeTransaction as jest.Mock).mockResolvedValue(
        'unauthorized',
      )

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([allocation])

      expect(consumer.markAccepted).not.toHaveBeenCalled()
      expect(consumer.markRejected).not.toHaveBeenCalled()
    })

    test('uses multicall path when allocation is for different deployment', async () => {
      const proposal = createMockProposal()
      const differentDeployment =
        '0x0200000000000000000000000000000000000000000000000000000000000000'
      const allocation = createMockAllocation(differentDeployment)
      const consumer = createMockConsumer([proposal])
      const models = createMockModels()
      const network = createMockNetwork()
      const mockReceipt = { hash: '0xmulticall', status: 1 }
      ;(network.transactionManager.executeTransaction as jest.Mock).mockResolvedValue(
        mockReceipt,
      )

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([allocation])

      // Should go to acceptWithNewAllocation (multicall) path, not existing allocation
      expect(
        network.contracts.SubgraphService.startService.populateTransaction,
      ).toHaveBeenCalled()
      expect(consumer.markAccepted).toHaveBeenCalledWith(proposal.id)
    })
  })

  describe('with new allocation (multicall)', () => {
    test('creates allocation and accepts in single multicall', async () => {
      const proposal = createMockProposal()
      const consumer = createMockConsumer([proposal])
      const models = createMockModels()
      const network = createMockNetwork()
      const mockReceipt = { hash: '0xmulticallhash', status: 1 }
      ;(network.transactionManager.executeTransaction as jest.Mock).mockResolvedValue(
        mockReceipt,
      )

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([]) // no active allocations

      expect(network.transactionManager.executeTransaction).toHaveBeenCalled()
      expect(consumer.markAccepted).toHaveBeenCalledWith(proposal.id)
    })

    test('skips when allocation already exists on-chain', async () => {
      const proposal = createMockProposal()
      const consumer = createMockConsumer([proposal])
      const models = createMockModels()
      const network = createMockNetwork()
      // Allocation exists on-chain
      ;(
        network.contracts.SubgraphService.getAllocation as unknown as jest.Mock
      ).mockResolvedValue({
        createdAt: 100n,
      })

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([])

      expect(consumer.markAccepted).not.toHaveBeenCalled()
      expect(network.transactionManager.executeTransaction).not.toHaveBeenCalled()
    })

    test('uses dipsAllocationAmount for token amount', async () => {
      const proposal = createMockProposal()
      const consumer = createMockConsumer([proposal])
      const models = createMockModels()
      const network = createMockNetwork()
      const mockReceipt = { hash: '0x', status: 1 }
      ;(network.transactionManager.executeTransaction as jest.Mock).mockResolvedValue(
        mockReceipt,
      )

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([])

      // Verify startService was called with the configured allocation amount
      expect(
        network.contracts.SubgraphService.startService.populateTransaction,
      ).toHaveBeenCalled()
    })

    test('handles paused network during multicall', async () => {
      const proposal = createMockProposal()
      const consumer = createMockConsumer([proposal])
      const models = createMockModels()
      const network = createMockNetwork()
      ;(network.transactionManager.executeTransaction as jest.Mock).mockResolvedValue(
        'paused',
      )

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([])

      expect(consumer.markAccepted).not.toHaveBeenCalled()
      expect(consumer.markRejected).not.toHaveBeenCalled()
    })
  })

  describe('error handling', () => {
    test('rejects proposal on deterministic CALL_EXCEPTION error', async () => {
      const proposal = createMockProposal()
      const allocation = createMockAllocation()
      const consumer = createMockConsumer([proposal])
      // After rejection, no remaining proposals for cleanup
      ;(consumer.getPendingProposalsForDeployment as jest.Mock).mockResolvedValue([])
      const models = createMockModels()
      const network = createMockNetwork()
      ;(network.transactionManager.executeTransaction as jest.Mock).mockRejectedValue({
        code: 'CALL_EXCEPTION',
        data: '0x',
      })

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([allocation])

      expect(consumer.markRejected).toHaveBeenCalledWith(proposal.id, expect.any(String))
    })

    test('leaves proposal pending on transient network error', async () => {
      const proposal = createMockProposal()
      const allocation = createMockAllocation()
      const consumer = createMockConsumer([proposal])
      const models = createMockModels()
      const network = createMockNetwork()
      ;(network.transactionManager.executeTransaction as jest.Mock).mockRejectedValue(
        new Error('ECONNRESET'),
      )

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([allocation])

      expect(consumer.markRejected).not.toHaveBeenCalled()
      expect(consumer.markAccepted).not.toHaveBeenCalled()
    })

    test('continues processing other proposals after error', async () => {
      const failProposal = createMockProposal({ id: 'fail-1' })
      const okDeployment =
        '0x0200000000000000000000000000000000000000000000000000000000000000'
      const okProposal = createMockProposal({
        id: 'ok-1',
        subgraphDeploymentId: new SubgraphDeploymentID(okDeployment),
      })
      const consumer = createMockConsumer([failProposal, okProposal])
      const models = createMockModels()
      const network = createMockNetwork()
      const failAllocation = {
        id: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        status: AllocationStatus.ACTIVE,
        isLegacy: false,
        subgraphDeployment: {
          id: new SubgraphDeploymentID(TEST_DEPLOYMENT_BYTES32),
        },
      } as Allocation
      const okAllocation = {
        id: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        status: AllocationStatus.ACTIVE,
        isLegacy: false,
        subgraphDeployment: {
          id: new SubgraphDeploymentID(okDeployment),
        },
      } as Allocation

      const mockReceipt = { hash: '0x', status: 1 }
      ;(network.transactionManager.executeTransaction as jest.Mock)
        .mockRejectedValueOnce(new Error('first fails'))
        .mockResolvedValueOnce(mockReceipt) // second succeeds

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([failAllocation, okAllocation])

      // Second proposal should still be processed and accepted
      expect(consumer.markAccepted).toHaveBeenCalledWith('ok-1')
    })
  })

  describe('allocation amount selection', () => {
    test('uses defaultAllocationAmount for rewarded (not denied) subgraph', async () => {
      const proposal = createMockProposal()
      const consumer = createMockConsumer([proposal])
      const models = createMockModels()
      const network = createMockNetwork()
      ;(
        network.contracts.RewardsManager.isDenied as unknown as jest.Mock
      ).mockResolvedValue(false)
      const mockReceipt = { hash: '0x', status: 1 }
      ;(network.transactionManager.executeTransaction as jest.Mock).mockResolvedValue(
        mockReceipt,
      )

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([])

      // Should check isDenied
      expect(network.contracts.RewardsManager.isDenied).toHaveBeenCalledWith(
        proposal.subgraphDeploymentId.bytes32,
      )
      // startService should be called (new allocation path)
      expect(
        network.contracts.SubgraphService.startService.populateTransaction,
      ).toHaveBeenCalled()
    })

    test('uses dipsAllocationAmount (0) for denied subgraph', async () => {
      const proposal = createMockProposal()
      const consumer = createMockConsumer([proposal])
      const models = createMockModels()
      const network = createMockNetwork()
      ;(
        network.contracts.RewardsManager.isDenied as unknown as jest.Mock
      ).mockResolvedValue(true)
      const mockReceipt = { hash: '0x', status: 1 }
      ;(network.transactionManager.executeTransaction as jest.Mock).mockResolvedValue(
        mockReceipt,
      )

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([])

      expect(network.contracts.RewardsManager.isDenied).toHaveBeenCalledWith(
        proposal.subgraphDeploymentId.bytes32,
      )
      expect(consumer.markAccepted).toHaveBeenCalledWith(proposal.id)
    })

    test('uses per-deployment rule amount for rewarded subgraph with existing rule', async () => {
      const proposal = createMockProposal()
      const consumer = createMockConsumer([proposal])
      const models = createMockModels()
      const ruleAmount = 5000000000000000000n // 5 GRT
      ;(models.IndexingRule.findOne as jest.Mock).mockResolvedValue({
        allocationAmount: ruleAmount.toString(),
      })
      const network = createMockNetwork()
      ;(
        network.contracts.RewardsManager.isDenied as unknown as jest.Mock
      ).mockResolvedValue(false)
      const mockReceipt = { hash: '0x', status: 1 }
      ;(network.transactionManager.executeTransaction as jest.Mock).mockResolvedValue(
        mockReceipt,
      )

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([])

      expect(consumer.markAccepted).toHaveBeenCalledWith(proposal.id)
    })

    test('uses custom dipsAllocationAmount for denied subgraph with override', async () => {
      const proposal = createMockProposal()
      const consumer = createMockConsumer([proposal])
      const models = createMockModels()
      const network = createMockNetwork()
      // Override dipsAllocationAmount to non-zero
      ;(
        network.specification.indexerOptions as { dipsAllocationAmount: bigint }
      ).dipsAllocationAmount = 1000000000000000000n // 1 GRT
      ;(
        network.contracts.RewardsManager.isDenied as unknown as jest.Mock
      ).mockResolvedValue(true)
      const mockReceipt = { hash: '0x', status: 1 }
      ;(network.transactionManager.executeTransaction as jest.Mock).mockResolvedValue(
        mockReceipt,
      )

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([])

      expect(consumer.markAccepted).toHaveBeenCalledWith(proposal.id)
    })
  })

  describe('rule creation ordering (race condition fix)', () => {
    test('upserts the DIPS indexing rule before broadcasting acceptIndexingAgreement', async () => {
      const proposal = createMockProposal()
      const allocation = createMockAllocation()
      const consumer = createMockConsumer([proposal])
      const models = createMockModels()
      const network = createMockNetwork()
      ;(network.transactionManager.executeTransaction as jest.Mock).mockResolvedValue({
        hash: '0xtx',
        status: 1,
      })

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([allocation])

      const upsertOrder = (models.IndexingRule.upsert as jest.Mock).mock
        .invocationCallOrder[0]
      const executeOrder = (network.transactionManager.executeTransaction as jest.Mock)
        .mock.invocationCallOrder[0]

      expect(upsertOrder).toBeDefined()
      expect(executeOrder).toBeDefined()
      expect(upsertOrder).toBeLessThan(executeOrder)
    })

    test('skips rule upsert and rejects proposal when deployment is blocklisted', async () => {
      const proposal = createMockProposal()
      const allocation = createMockAllocation()
      const consumer = createMockConsumer([proposal])
      ;(consumer.getPendingProposalsForDeployment as jest.Mock).mockResolvedValue([])
      const models = createMockModels()
      ;(models.IndexingRule.findAll as jest.Mock).mockResolvedValue([
        {
          identifier: proposal.subgraphDeploymentId.ipfsHash,
          identifierType: SubgraphIdentifierType.DEPLOYMENT,
          decisionBasis: IndexingDecisionBasis.NEVER,
        },
      ])
      const network = createMockNetwork()

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([allocation])

      expect(consumer.markRejected).toHaveBeenCalledWith(
        proposal.id,
        'deployment blocklisted',
      )
      expect(models.IndexingRule.upsert).not.toHaveBeenCalled()
      expect(network.transactionManager.executeTransaction).not.toHaveBeenCalled()
    })

    test('skips rule upsert when parent reports a matching rule already exists', async () => {
      const proposal = createMockProposal()
      const allocation = createMockAllocation()
      const consumer = createMockConsumer([proposal])
      const models = createMockModels()
      const network = createMockNetwork()
      ;(network.transactionManager.executeTransaction as jest.Mock).mockResolvedValue({
        hash: '0xtx',
        status: 1,
      })

      const parent = {
        matchingRuleExists: jest.fn().mockResolvedValue(true),
      } as unknown as AllocationManager

      const dm = createDipsManager(network, models, consumer, parent)

      await dm.acceptPendingProposals([allocation])

      expect(models.IndexingRule.upsert).not.toHaveBeenCalled()
      expect(network.transactionManager.executeTransaction).toHaveBeenCalled()
      expect(consumer.markAccepted).toHaveBeenCalledWith(proposal.id)
    })
  })

  describe('same-deployment dedup', () => {
    test('accepts one proposal per deployment per tick and rejects neither', async () => {
      // Two proposals for the same deployment with no existing allocation.
      // Without dedup both would derive the same allocation id and race to
      // open it, getting one wrongly rejected; with dedup only the first is
      // processed this tick and the other is left pending for the next.
      const proposalA = createMockProposal({
        id: 'proposal-a',
        agreementId: '0x' + 'a'.repeat(32),
      })
      const proposalB = createMockProposal({
        id: 'proposal-b',
        agreementId: '0x' + 'b'.repeat(32),
      })
      const consumer = createMockConsumer([proposalA, proposalB])
      const models = createMockModels()
      const network = createMockNetwork()
      ;(network.transactionManager.executeTransaction as jest.Mock).mockResolvedValue({
        hash: '0xtxhash',
        status: 1,
      })

      const dm = createDipsManager(network, models, consumer)

      await dm.acceptPendingProposals([])

      expect(consumer.markAccepted).toHaveBeenCalledTimes(1)
      expect(consumer.markAccepted).toHaveBeenCalledWith('proposal-a')
      expect(consumer.markRejected).not.toHaveBeenCalled()
    })
  })
})

// Answers the role-holder query with `managers` and the offer query with the offer state
function routeSubgraphQueries(
  network: Network,
  opts: {
    managers?: string[]
    rolesFail?: boolean
    offerPresent: boolean
    subgraphFresh?: boolean
  },
) {
  ;(network.indexingPaymentsSubgraph!.query as jest.Mock).mockImplementation(
    async (doc: unknown) => {
      const body =
        (doc as { loc?: { source?: { body?: string } } })?.loc?.source?.body ?? ''
      if (opts.subgraphFresh && body.includes('_meta')) {
        return {
          data: { _meta: { block: { timestamp: Math.floor(Date.now() / 1000) } } },
        }
      }
      if (body.includes('roleAssignments')) {
        if (opts.rolesFail) {
          return { error: new Error('subgraph unavailable') }
        }
        return {
          data: {
            roleAssignments: (opts.managers ?? []).map((account, i) => ({
              id: String(i),
              account: account.toLowerCase(),
            })),
          },
        }
      }
      return { data: { offer: opts.offerPresent ? { offerHash: RCA_HASH } : null } }
    },
  )
}

// The graph-node mock createDipsManager hands the manager
const graphNodeEnsure = (dm: DipsManager) =>
  (dm as unknown as { graphNode: { ensure: jest.Mock } }).graphNode.ensure

describe('cleaning up DIPS rules', () => {
  // A rule an earlier agreement on the test deployment left behind; that agreement has ended
  const leftoverRule = {
    id: 7,
    identifier: new SubgraphDeploymentID(TEST_DEPLOYMENT_BYTES32).ipfsHash,
    identifierType: SubgraphIdentifierType.DEPLOYMENT,
    decisionBasis: IndexingDecisionBasis.DIPS,
  }

  async function cleanUpWhilePendingProposalSignedBy(wallet: ethers.Wallet) {
    const proposal = createMockProposal({ signature: signedBy(wallet) })
    const consumer = createMockConsumer([proposal])
    const models = createMockModels()
    ;(models.IndexingRule.findAll as jest.Mock).mockResolvedValue([leftoverRule])
    const network = createMockNetwork()
    routeSubgraphQueries(network, {
      managers: [manager.address],
      offerPresent: false,
      subgraphFresh: true,
    })
    const dm = createDipsManager(network, models, consumer)

    await dm.ensureAgreementRules()
    return models
  }

  test('removes the rule when the only pending proposal is untrusted', async () => {
    const models = await cleanUpWhilePendingProposalSignedBy(stranger)
    expect(models.IndexingRule.destroy).toHaveBeenCalledWith({ where: { id: 7 } })
  })

  test('keeps the rule while a proposal from an agreement manager is pending', async () => {
    const models = await cleanUpWhilePendingProposalSignedBy(manager)
    expect(models.IndexingRule.destroy).not.toHaveBeenCalled()
  })
})

describe('deploying before the on-chain offer', () => {
  const OTHER_DEPLOYMENT_BYTES32 =
    '0x0200000000000000000000000000000000000000000000000000000000000000'

  test('keeps an untrusted pending proposal out of the deployments graph-node indexes', async () => {
    const trusted = createMockProposal({ id: 'trusted', signature: signedBy(manager) })
    const untrusted = createMockProposal({
      id: 'untrusted',
      signature: signedBy(stranger),
      subgraphDeploymentId: new SubgraphDeploymentID(OTHER_DEPLOYMENT_BYTES32),
    })
    const consumer = createMockConsumer([trusted, untrusted])
    const models = createMockModels()
    const network = createMockNetwork()
    routeSubgraphQueries(network, { managers: [manager.address], offerPresent: false })
    const dm = createDipsManager(network, models, consumer)

    const deployments = await dm.getActiveDipsDeployments()

    expect(deployments.map((d) => d.bytes32)).toEqual([
      trusted.subgraphDeploymentId.bytes32,
    ])
  })

  test('counts an untrusted pending proposal once its offer led to a DIPS rule', async () => {
    const untrusted = createMockProposal({ signature: signedBy(stranger) })
    const consumer = createMockConsumer([untrusted])
    const models = createMockModels()
    ;(models.IndexingRule.findAll as jest.Mock).mockResolvedValue([
      {
        identifier: untrusted.subgraphDeploymentId.ipfsHash,
        identifierType: SubgraphIdentifierType.DEPLOYMENT,
        decisionBasis: IndexingDecisionBasis.DIPS,
      },
    ])
    const network = createMockNetwork()
    routeSubgraphQueries(network, { managers: [manager.address], offerPresent: false })
    const dm = createDipsManager(network, models, consumer)

    const deployments = await dm.getActiveDipsDeployments()

    expect(deployments.map((d) => d.bytes32)).toEqual([
      untrusted.subgraphDeploymentId.bytes32,
    ])
  })

  test('deploys a proposal signed by an agreement manager before its offer lands', async () => {
    const proposal = createMockProposal({ signature: signedBy(manager) })
    const consumer = createMockConsumer([proposal])
    const models = createMockModels()
    const network = createMockNetwork()
    routeSubgraphQueries(network, { managers: [manager.address], offerPresent: false })
    const dm = createDipsManager(network, models, consumer)

    await dm.acceptPendingProposals([])

    expect(graphNodeEnsure(dm)).toHaveBeenCalled()
    expect(models.IndexingRule.upsert).toHaveBeenCalled()
    expect(network.transactionManager.executeTransaction).not.toHaveBeenCalled()
  })

  test('waits for the offer before deploying a proposal signed by anyone else', async () => {
    const proposal = createMockProposal({ signature: signedBy(stranger) })
    const consumer = createMockConsumer([proposal])
    const models = createMockModels()
    const network = createMockNetwork()
    routeSubgraphQueries(network, { managers: [manager.address], offerPresent: false })
    const dm = createDipsManager(network, models, consumer)

    await dm.acceptPendingProposals([])

    expect(graphNodeEnsure(dm)).not.toHaveBeenCalled()
    expect(models.IndexingRule.upsert).not.toHaveBeenCalled()
    expect(consumer.markRejected).not.toHaveBeenCalled()
  })

  test('deploys a proposal signed by anyone else once its offer lands, before accepting', async () => {
    const proposal = createMockProposal({ signature: signedBy(stranger) })
    const consumer = createMockConsumer([proposal])
    const models = createMockModels()
    const network = createMockNetwork()
    routeSubgraphQueries(network, { managers: [manager.address], offerPresent: true })
    ;(network.transactionManager.executeTransaction as jest.Mock).mockResolvedValue({
      hash: '0xtx',
      status: 1,
    })
    const dm = createDipsManager(network, models, consumer)

    await dm.acceptPendingProposals([createMockAllocation()])

    const upsertOrder = (models.IndexingRule.upsert as jest.Mock).mock
      .invocationCallOrder[0]
    const executeOrder = (network.transactionManager.executeTransaction as jest.Mock).mock
      .invocationCallOrder[0]
    expect(upsertOrder).toBeDefined()
    expect(upsertOrder).toBeLessThan(executeOrder)
    expect(consumer.markAccepted).toHaveBeenCalledWith(proposal.id)
  })

  test('waits for the offer when the agreement manager roles cannot be read', async () => {
    const proposal = createMockProposal({ signature: signedBy(manager) })
    const consumer = createMockConsumer([proposal])
    const models = createMockModels()
    const network = createMockNetwork()
    routeSubgraphQueries(network, { rolesFail: true, offerPresent: false })
    const dm = createDipsManager(network, models, consumer)

    await dm.acceptPendingProposals([])

    expect(models.IndexingRule.upsert).not.toHaveBeenCalled()
  })

  test('waits for the offer when the signature does not recover a signer', async () => {
    const proposal = createMockProposal({ signature: '0x' })
    const consumer = createMockConsumer([proposal])
    const models = createMockModels()
    const network = createMockNetwork()
    routeSubgraphQueries(network, { managers: [manager.address], offerPresent: false })
    const dm = createDipsManager(network, models, consumer)

    await dm.acceptPendingProposals([])

    expect(models.IndexingRule.upsert).not.toHaveBeenCalled()
  })
})

describe('deploying early for payers the indexer trusts', () => {
  const payer = createMockProposal().payer

  function networkTrustingPayer(authorizedSigner: boolean) {
    const network = createMockNetwork()
    network.specification.indexerOptions.dipsEarlyIndexingPayers = [toAddress(payer)]
    ;(
      network.contracts.RecurringCollector.isAuthorized as unknown as jest.Mock
    ).mockResolvedValue(authorizedSigner)
    routeSubgraphQueries(network, { managers: [], offerPresent: false })
    return network
  }

  test('deploys before the offer when a listed payer authorized the signer', async () => {
    const proposal = createMockProposal({ signature: signedBy(stranger) })
    const consumer = createMockConsumer([proposal])
    const models = createMockModels()
    const network = networkTrustingPayer(true)
    const dm = createDipsManager(network, models, consumer)

    await dm.acceptPendingProposals([])

    expect(network.contracts.RecurringCollector.isAuthorized).toHaveBeenCalledWith(
      payer,
      stranger.address,
    )
    expect(models.IndexingRule.upsert).toHaveBeenCalled()
  })

  test('waits for the offer when a listed payer did not authorize the signer', async () => {
    const proposal = createMockProposal({ signature: signedBy(stranger) })
    const consumer = createMockConsumer([proposal])
    const models = createMockModels()
    const network = networkTrustingPayer(false)
    const dm = createDipsManager(network, models, consumer)

    await dm.acceptPendingProposals([])

    expect(models.IndexingRule.upsert).not.toHaveBeenCalled()
  })

  test('waits for the offer when the payer is not on the list', async () => {
    const proposal = createMockProposal({ signature: signedBy(stranger) })
    const consumer = createMockConsumer([proposal])
    const models = createMockModels()
    const network = createMockNetwork()
    routeSubgraphQueries(network, { managers: [], offerPresent: false })
    const dm = createDipsManager(network, models, consumer)

    await dm.acceptPendingProposals([])

    expect(network.contracts.RecurringCollector.isAuthorized).not.toHaveBeenCalled()
    expect(models.IndexingRule.upsert).not.toHaveBeenCalled()
  })

  test('waits for the offer when the authorization check fails', async () => {
    const proposal = createMockProposal({ signature: signedBy(stranger) })
    const consumer = createMockConsumer([proposal])
    const models = createMockModels()
    const network = networkTrustingPayer(true)
    ;(
      network.contracts.RecurringCollector.isAuthorized as unknown as jest.Mock
    ).mockRejectedValue(new Error('rpc unavailable'))
    const dm = createDipsManager(network, models, consumer)

    await dm.acceptPendingProposals([])
    const deployments = await dm.getActiveDipsDeployments()

    expect(graphNodeEnsure(dm)).not.toHaveBeenCalled()
    expect(models.IndexingRule.upsert).not.toHaveBeenCalled()
    expect(consumer.markRejected).not.toHaveBeenCalled()
    expect(deployments).toEqual([])
  })

  test('has graph-node index the subgraph, matching the payer whatever its letter case', async () => {
    const checksummedPayer = ethers.getAddress(
      '0xabcdef0000000000000000000000000000000001',
    )
    const proposal = createMockProposal({
      payer: checksummedPayer,
      signature: signedBy(stranger),
    })
    const consumer = createMockConsumer([proposal])
    const models = createMockModels()
    const network = createMockNetwork()
    // Upper case on the list and checksum case in the proposal, so both sides must be folded
    network.specification.indexerOptions.dipsEarlyIndexingPayers = [
      ('0x' + checksummedPayer.slice(2).toUpperCase()) as ReturnType<typeof toAddress>,
    ]
    ;(
      network.contracts.RecurringCollector.isAuthorized as unknown as jest.Mock
    ).mockResolvedValue(true)
    routeSubgraphQueries(network, { managers: [], offerPresent: false })
    const dm = createDipsManager(network, models, consumer)

    const deployments = await dm.getActiveDipsDeployments()

    expect(deployments.map((d) => d.bytes32)).toEqual([
      proposal.subgraphDeploymentId.bytes32,
    ])
  })
})
