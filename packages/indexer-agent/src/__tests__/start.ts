import axios from 'axios'
import yargs from 'yargs'
import { createLogger } from '@graphprotocol/common-ts'
import { createNetworkSpecification, start } from '../commands/start'

jest.mock('axios')

const requiredArgs = [
  '--network-provider=http://localhost:8545',
  '--mnemonic=test test test test test test test test test test test junk',
  '--indexer-address=0x0000000000000000000000000000000000000001',
  '--public-indexer-url=http://localhost:7600',
  '--network-subgraph-endpoint=http://localhost:8000/subgraphs/network',
  '--epoch-subgraph-endpoint=http://localhost:8000/subgraphs/epoch',
  '--gateway-endpoint=http://localhost:7700',
  '--postgres-host=localhost',
  '--postgres-database=indexer',
  '--ipfs-endpoint=http://localhost:5001',
  '--graph-node-query-endpoint=http://localhost:8000',
  '--graph-node-status-endpoint=http://localhost:8030/graphql',
  '--graph-node-admin-endpoint=http://localhost:8020',
]

const parseStartArgs = (extraArgs: string[]) =>
  start.builder(yargs([])).parseSync([...requiredArgs, ...extraArgs])

describe('createNetworkSpecification', () => {
  const logger = createLogger({
    name: 'IndexerAgent',
    async: false,
    level: 'fatal',
  })

  beforeEach(() => {
    // Arbitrum Sepolia
    jest
      .mocked(axios.post)
      .mockResolvedValue({ status: 200, data: { result: '0x66eee' } })
  })

  test('applies --base-fee-per-gas-max and --transaction-attempts', async () => {
    const argv = parseStartArgs([
      '--base-fee-per-gas-max=0.1',
      '--transaction-attempts=3',
    ])

    const spec = await createNetworkSpecification(argv, logger)

    expect(spec.transactionMonitoring.baseFeePerGasMax).toBe(0.1 * 10 ** 9)
    expect(spec.transactionMonitoring.maxTransactionAttempts).toBe(3)
  })

  test('keeps the defaults when the options are not set', async () => {
    const spec = await createNetworkSpecification(parseStartArgs([]), logger)

    expect(spec.transactionMonitoring.baseFeePerGasMax).toBeUndefined()
    expect(spec.transactionMonitoring.maxTransactionAttempts).toBe(0)
  })
})
