import { createLogger, Eventual, Logger } from '@graphprotocol/common-ts'
import {
  AbiCoder,
  FeeData,
  getAddress,
  HDNodeWallet,
  Interface,
  makeError,
  Provider,
} from 'ethers'
import { TransactionManager } from '../transactions'
import { TransactionMonitoring } from '../network-specification'
import { IndexerErrorCode } from '../errors'
import { TransactionType } from '../types'
import { tryParseCustomError } from '../utils'

// The retry loop waits 30s before giving up or reporting IE058; don't make the tests wait
jest.mock('delay', () => jest.fn(() => Promise.resolve()))

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const __LOG_LEVEL__: any

const NONCE = 7
const GAS_LIMIT = 150_000n
const MAX_FEE = 2_000_000_000n
const TIP = 1_000_000_000n
// Checksummed, as the decoded custom error shows it
const ALLOCATION = getAddress('0x000000000000000000000000000000000000000a')

const sentTx = (overrides: Record<string, unknown> = {}) => ({
  hash: '0x' + 'aa'.repeat(32),
  nonce: NONCE,
  to: '0x0000000000000000000000000000000000000001',
  from: '0x0000000000000000000000000000000000000002',
  data: '0x12345678',
  value: 0n,
  chainId: 42161n,
  gasLimit: GAS_LIMIT,
  // ethers leaves gasPrice null on a type 2 transaction
  gasPrice: null,
  maxFeePerGas: MAX_FEE,
  maxPriorityFeePerGas: TIP,
  ...overrides,
})

const receipt = (status: number, gasUsed: bigint) => ({
  status,
  gasUsed,
  blockNumber: 100,
  hash: '0x' + 'aa'.repeat(32),
  logs: [],
})

// What ethers v6 rejects with when eth_call reverts: a CALL_EXCEPTION, with no `body`
const callException = (data: string | null, reason: string | null = null) =>
  makeError('execution reverted', 'CALL_EXCEPTION', {
    action: 'call',
    data,
    reason,
    transaction: { to: sentTx().to, data: sentTx().data },
    invocation: null,
    revert: null,
  })

// A custom error the SubgraphService reverts with, which toolshed can decode
const allocationClosed = new Interface([
  'error AllocationManagerAllocationClosed(address allocationId)',
]).encodeErrorResult('AllocationManagerAllocationClosed', [ALLOCATION])

const errorString = (reason: string) =>
  '0x08c379a0' + AbiCoder.defaultAbiCoder().encode(['string'], [reason]).slice(2)

// What ethers v6 maps a node's "nonce too low" to
const nonceExpired = () =>
  makeError('nonce has already been used', 'NONCE_EXPIRED', { transaction: {} })

// What ethers v6 `waitForTransaction` rejects with after `gasIncreaseTimeout`
const timeout = () =>
  makeError('timeout', 'TIMEOUT', { operation: 'waitForTransaction', reason: 'timeout' })

const build = (
  logger: Logger,
  {
    tx = sentTx(),
    feeData = { gasPrice: null, maxFeePerGas: MAX_FEE, maxPriorityFeePerGas: TIP },
    maxTransactionAttempts = 0,
  }: {
    tx?: ReturnType<typeof sentTx>
    feeData?: Record<string, bigint | null>
    maxTransactionAttempts?: number
  } = {},
) => {
  const ethereum = { waitForTransaction: jest.fn(), call: jest.fn() }
  // Resending on a used nonce fails, as on a node, so a regression fails instead of looping
  const wallet = { sendTransaction: jest.fn().mockRejectedValue(nonceExpired()) }
  const eventual = (value: boolean) =>
    ({ value: async () => value }) as unknown as Eventual<boolean>
  const manager = new TransactionManager(
    ethereum as unknown as Provider,
    wallet as unknown as HDNodeWallet,
    eventual(false),
    eventual(true),
    {
      confirmationBlocks: 1,
      gasIncreaseTimeout: 240_000,
      gasIncreaseFactor: 1.2,
      gasPriceMax: 100,
      baseFeePerGasMax: 100,
      maxTransactionAttempts,
    } as TransactionMonitoring,
  )
  jest
    .spyOn(manager, 'waitForGasPricesBelowThreshold')
    .mockResolvedValue(feeData as unknown as FeeData)
  const send = jest.fn().mockResolvedValue(tx)
  const execute = () => manager.executeTransaction(async () => 100_000n, send, logger)
  return { manager, ethereum, wallet, execute }
}

const bump = (value: bigint) => (value * 1200n) / 1000n

let logger: Logger

beforeAll(() => {
  logger = createLogger({
    name: 'transactions-test',
    async: false,
    level: __LOG_LEVEL__ ?? 'error',
  })
})

describe('TransactionManager.executeTransaction with a reverted transaction', () => {
  it('reports a first-attempt revert as a revert, not IE058, and does not resend it', async () => {
    const { ethereum, wallet, execute } = build(logger)
    ethereum.waitForTransaction.mockResolvedValue(receipt(0, 90_000n))
    ethereum.call.mockRejectedValue(callException('0xdeadbeef'))

    await expect(execute()).rejects.toMatchObject({ code: IndexerErrorCode.IE051 })
    // The revert is replayed with the transaction that was actually sent
    expect(ethereum.call).toHaveBeenCalledWith(
      expect.objectContaining({ to: sentTx().to, data: sentTx().data }),
    )
    // The reverted transaction was mined and used its nonce, so it must not be resent
    expect(wallet.sendTransaction).not.toHaveBeenCalled()
  })

  it('reports a revert whose replay now succeeds as unknown, and does not resend it', async () => {
    const { ethereum, wallet, execute } = build(logger)
    ethereum.waitForTransaction.mockResolvedValue(receipt(0, 90_000n))
    ethereum.call.mockResolvedValue('0x')

    await expect(execute()).rejects.toMatchObject({ code: IndexerErrorCode.IE051 })
    expect(wallet.sendTransaction).not.toHaveBeenCalled()
  })

  it('reports the decoded custom error of a contract revert to callers', async () => {
    const { ethereum, wallet, execute } = build(logger)
    ethereum.waitForTransaction.mockResolvedValue(receipt(0, 90_000n))
    ethereum.call.mockRejectedValue(callException(allocationClosed))

    const error = await execute().catch((e) => e)
    expect(error).toMatchObject({ code: IndexerErrorCode.IE057 })
    expect(tryParseCustomError(error)).toBe(
      `AllocationManagerAllocationClosed(allocationId: ${ALLOCATION})`,
    )
    expect(wallet.sendTransaction).not.toHaveBeenCalled()
  })

  it('reports the reason of a revert with a reason string', async () => {
    const { ethereum, wallet, execute } = build(logger)
    ethereum.waitForTransaction.mockResolvedValue(receipt(0, 90_000n))
    ethereum.call.mockRejectedValue(
      callException(errorString('Allocation closed'), 'Allocation closed'),
    )

    const error = await execute().catch((e) => e)
    expect(error).toMatchObject({
      code: IndexerErrorCode.IE057,
      cause: { reason: 'Allocation closed' },
    })
    expect(wallet.sendTransaction).not.toHaveBeenCalled()
  })

  it('retries an out-of-gas revert on the next nonce with a higher gas limit', async () => {
    const { ethereum, wallet, execute } = build(logger)
    ethereum.waitForTransaction
      .mockResolvedValueOnce(receipt(0, GAS_LIMIT)) // used all of its gas
      .mockResolvedValueOnce(receipt(1, 120_000n))
    wallet.sendTransaction.mockResolvedValue(
      sentTx({ hash: '0x' + 'bb'.repeat(32), nonce: NONCE + 1 }),
    )

    await expect(execute()).resolves.toMatchObject({ status: 1 })
    expect(wallet.sendTransaction).toHaveBeenCalledTimes(1)
    expect(wallet.sendTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ nonce: NONCE + 1, gasLimit: bump(GAS_LIMIT) }),
    )
  })

  it('retries an out-of-gas revert of the first transaction of a wallet on nonce 1', async () => {
    const { ethereum, wallet, execute } = build(logger, { tx: sentTx({ nonce: 0 }) })
    ethereum.waitForTransaction
      .mockResolvedValueOnce(receipt(0, GAS_LIMIT))
      .mockResolvedValueOnce(receipt(1, 120_000n))
    wallet.sendTransaction.mockResolvedValue(
      sentTx({ hash: '0x' + 'bb'.repeat(32), nonce: 1 }),
    )

    await expect(execute()).resolves.toMatchObject({ status: 1 })
    expect(wallet.sendTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ nonce: 1 }),
    )
  })
})

describe('TransactionManager.executeTransaction with a transaction that is not mined in time', () => {
  it('resends it on the same nonce with higher fees', async () => {
    const { ethereum, wallet, execute } = build(logger)
    ethereum.waitForTransaction
      .mockRejectedValueOnce(timeout())
      .mockResolvedValueOnce(receipt(1, 90_000n))
    wallet.sendTransaction.mockResolvedValue(sentTx({ hash: '0x' + 'bb'.repeat(32) }))

    await expect(execute()).resolves.toMatchObject({ status: 1 })
    expect(wallet.sendTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        nonce: NONCE,
        maxFeePerGas: bump(MAX_FEE),
        maxPriorityFeePerGas: bump(TIP),
      }),
    )
  })

  it('raises the max fee of an EIP-1559 transaction with a tip of 0', async () => {
    // Arbitrum One RPCs report a tip of 0
    const feeData = {
      gasPrice: 100_000_000n,
      maxFeePerGas: MAX_FEE,
      maxPriorityFeePerGas: 0n,
    }
    const { ethereum, wallet, execute } = build(logger, {
      tx: sentTx({ maxPriorityFeePerGas: 0n }),
      feeData,
    })
    ethereum.waitForTransaction
      .mockRejectedValueOnce(timeout())
      .mockResolvedValueOnce(receipt(1, 90_000n))
    wallet.sendTransaction.mockResolvedValue(sentTx({ hash: '0x' + 'bb'.repeat(32) }))

    await expect(execute()).resolves.toMatchObject({ status: 1 })
    expect(wallet.sendTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ nonce: NONCE, maxFeePerGas: bump(MAX_FEE) }),
    )
  })

  it('throws the last error instead of returning no receipt when out of attempts', async () => {
    const { ethereum, wallet, execute } = build(logger, { maxTransactionAttempts: 1 })
    ethereum.waitForTransaction.mockRejectedValue(timeout())

    await expect(execute()).rejects.toMatchObject({ code: 'TIMEOUT' })
    expect(wallet.sendTransaction).not.toHaveBeenCalled()
  })
})

describe('TransactionManager.transactionType', () => {
  it('treats a tip of 0 as an EIP-1559 fee, as ethers does', async () => {
    const { manager } = build(logger)
    await expect(
      manager.transactionType(new FeeData(100_000_000n, MAX_FEE, 0n)),
    ).resolves.toBe(TransactionType.TWO)
  })
})

describe('tryParseCustomError', () => {
  it('returns the error, not null, when the revert data is not a known custom error', () => {
    const error = callException('0xdeadbeef')
    expect(tryParseCustomError(error)).toBe(error)
  })
})
