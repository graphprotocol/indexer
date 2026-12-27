/* eslint-disable @typescript-eslint/no-explicit-any */
import { createLogger, createMetrics, mutable } from '@graphprotocol/common-ts'
import { print } from 'graphql'
import { register } from 'prom-client'
import { GraphTallyCollector } from '../graph-tally-collector'

const RAV_CHECK_INTERVAL = 900
const ONE_GRT = 10n ** 18n

const INDEXER = '0x1111111111111111111111111111111111111111'
const PAYER = '0x2222222222222222222222222222222222222222'
const COLLECTOR = '0x5555555555555555555555555555555555555555'
const ALLOCATION = '0x3333333333333333333333333333333333333333'

const rav = (allocationId: string, valueAggregate = 10n * ONE_GRT) => {
  const fields = {
    collectionId: `0x${allocationId.slice(2).padStart(64, '0')}`,
    payer: PAYER,
    dataService: INDEXER,
    serviceProvider: INDEXER,
    timestampNs: 1n,
    valueAggregate,
    metadata: '0x',
  }
  return {
    ...fields,
    redeemedAt: null as Date | null,
    getSignedRAV: () => ({ rav: fields, signature: Buffer.alloc(65, 1) }),
  }
}

// Drives the real processing loop: only the database, the network subgraph and the
// chain are replaced. The pending RAVs stay the same between passes unless a test
// changes them, which is what closed allocations look like.
describe('GraphTallyCollector RAV processing', () => {
  const logger = createLogger({ name: 'test', async: false, level: 'fatal' })

  let ravs: ReturnType<typeof rav>[]
  let payerBalance: bigint
  let failEscrowQueryAfterEligibility: boolean
  let escrowQueries: number
  let estimateGas: jest.Mock
  let executeTransaction: jest.Mock

  const query = jest.fn(async (document: any, variables: any) => {
    const text = print(document)
    if (text.includes('PaymentsEscrowAccountQuery')) {
      // Every pass reads the escrow accounts three times: to settle, to select the
      // eligible RAVs and to submit them.
      if (++escrowQueries % 3 === 0 && failEscrowQueryAfterEligibility) {
        throw new Error('socket hang up')
      }
      return {
        data: {
          paymentsEscrowAccounts: variables.accountCursor
            ? []
            : [{ id: '0x1', balance: payerBalance.toString(), payer: { id: PAYER } }],
          graphTallyTokensCollecteds: [],
          _meta: { block: { hash: '0xb' } },
        },
      }
    }
    if (text.includes('paymentsEscrowTransactions')) {
      return {
        data: {
          paymentsEscrowTransactions: [],
          _meta: { block: { hash: '0xb', timestamp: 1_700_000_000 } },
        },
      }
    }
    return {
      data: {
        meta: { block: { hash: '0xb' } },
        allocations: variables.allocationIds.map((id: string) => ({
          id,
          status: 'Closed',
          subgraphDeployment: {
            id: '0x' + '44'.repeat(32),
            stakedTokens: '0',
            signalledTokens: '0',
            queryFeesAmount: '0',
            deniedAt: 0,
          },
          indexer: { id: INDEXER },
          allocatedTokens: '0',
          createdAtEpoch: 1,
          createdAtBlockHash: '0x0',
          closedAtEpoch: 2,
          closedAtBlockHash: '0x0',
          poi: null,
          queryFeeRebates: '0',
          queryFeesCollected: '0',
        })),
      },
    }
  })

  const startCollector = async () => {
    GraphTallyCollector.create({
      logger,
      metrics: createMetrics(),
      transactionManager: { executeTransaction } as any,
      models: {
        receiptAggregateVouchersV2: {
          findAll: jest.fn(async () => ravs),
          sequelize: {
            query: jest.fn(async (sql: string) => {
              if (sql.includes('SET redeemed_at = COALESCE')) {
                ravs.forEach((rav) => (rav.redeemedAt = new Date()))
              }
            }),
          },
        },
      } as any,
      contracts: {
        GraphTallyCollector: {
          target: COLLECTOR,
          interface: {
            getEvent: () => ({ topicHash: '0x0' }),
            decodeEventLog: () => ({
              collectionId: ravs[0].collectionId,
              tokens: ravs[0].valueAggregate,
            }),
          },
        },
        SubgraphService: {
          interface: { encodeFunctionData: () => '0x' },
          collect: { estimateGas },
        },
      } as any,
      allocations: mutable([]) as any,
      networkSpecification: {
        networkIdentifier: 'test',
        indexerOptions: {
          voucherRedemptionThreshold: ONE_GRT,
          finalityTime: 3600,
          address: INDEXER,
          ravCollectionMaxBatchSize: 50,
          ravCollectionInterval: 14_400,
          ravCheckInterval: RAV_CHECK_INTERVAL,
        },
      } as any,
      networkSubgraph: { query } as any,
    })
    await jest.advanceTimersByTimeAsync(0)
  }

  const nextPass = () => jest.advanceTimersByTimeAsync(RAV_CHECK_INTERVAL * 1000)

  // jest never sees the rejection itself, so count it like the agent does.
  const unhandledRejections: unknown[] = []
  const onUnhandledRejection = (err: unknown) => unhandledRejections.push(err)

  beforeEach(() => {
    jest.useFakeTimers()
    ravs = [rav(ALLOCATION)]
    payerBalance = 100n * ONE_GRT
    failEscrowQueryAfterEligibility = false
    escrowQueries = 0
    estimateGas = jest.fn().mockResolvedValue(1n)
    executeTransaction = jest.fn().mockResolvedValue({ logs: [] })
    unhandledRejections.length = 0
    process.on('unhandledRejection', onUnhandledRejection)
  })

  afterEach(() => {
    process.off('unhandledRejection', onUnhandledRejection)
    jest.useRealTimers()
    register.clear()
  })

  it('redeems a RAV once its payer tops up the escrow', async () => {
    payerBalance = 0n
    await startCollector()
    await nextPass()
    expect(executeTransaction).not.toHaveBeenCalled()

    payerBalance = 100n * ONE_GRT
    await nextPass()
    expect(executeTransaction).toHaveBeenCalledTimes(1)
  })

  it('validates a RAV again after estimateGas failed', async () => {
    estimateGas.mockRejectedValueOnce(new Error('node unavailable'))
    await startCollector()
    expect(executeTransaction).not.toHaveBeenCalled()

    await nextPass()
    expect(executeTransaction).toHaveBeenCalledTimes(1)
  })

  it('submits a RAV again after the transaction failed or the network was paused', async () => {
    executeTransaction
      .mockRejectedValueOnce(new Error('transaction reverted'))
      .mockResolvedValueOnce('paused')
    await startCollector()
    await nextPass()
    await nextPass()
    expect(executeTransaction).toHaveBeenCalledTimes(3)
  })

  it('keeps redeeming after a subgraph query fails during submission', async () => {
    failEscrowQueryAfterEligibility = true
    await startCollector()
    expect(executeTransaction).not.toHaveBeenCalled()

    failEscrowQueryAfterEligibility = false
    // Not even a new RAV used to be redeemed from here on.
    ravs = [...ravs, rav('0x6666666666666666666666666666666666666666')]
    await nextPass()
    expect(executeTransaction).toHaveBeenCalledTimes(1)
    expect(unhandledRejections).toEqual([])
  })

  it('leaves a redeemed RAV alone while the subgraph has not indexed it', async () => {
    executeTransaction.mockResolvedValueOnce({
      logs: [{ address: COLLECTOR, topics: ['0x0'], data: '0x' }],
    })
    await startCollector()
    expect(ravs[0].redeemedAt).not.toBeNull()

    await nextPass()
    expect(estimateGas).toHaveBeenCalledTimes(1)
    expect(executeTransaction).toHaveBeenCalledTimes(1)
  })

  it('does not start a pass while a submission is in flight', async () => {
    let finish: (receipt: unknown) => void = () => undefined
    executeTransaction.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    await startCollector()
    await nextPass()
    await nextPass()
    expect(executeTransaction).toHaveBeenCalledTimes(1)

    finish({ logs: [] })
    await jest.advanceTimersByTimeAsync(0)
    await nextPass()
    expect(executeTransaction).toHaveBeenCalledTimes(2)
  })
})
