import { Logger } from '@graphprotocol/common-ts'
import { AgentOptions, reviewArgumentsForWarnings } from '../commands/start'

// Runs the startup review on the command line defaults, with the given overrides,
// and returns the gas warnings it logged.
function gasWarnings(overrides: Partial<AgentOptions>): string[] {
  const warn = jest.fn()
  const logger = { warn, debug: jest.fn() } as unknown as Logger
  const argv = {
    gasIncreaseTimeout: 240,
    gasIncreaseFactor: 1.2,
    rebateClaimThreshold: 1,
    voucherRedemptionThreshold: 1,
    rebateClaimMaxBatchSize: 100,
    voucherRedemptionMaxBatchSize: 100,
    ...overrides,
  } as AgentOptions
  reviewArgumentsForWarnings(argv, logger)
  return warn.mock.calls
    .map(([message]) => message as string)
    .filter(message => message.startsWith('Gas'))
}

describe('reviewArgumentsForWarnings', () => {
  test('does not warn about the default gas settings', () => {
    expect(gasWarnings({})).toEqual([])
  })

  test('warns when the gas increase timeout is under 90 seconds', () => {
    expect(gasWarnings({ gasIncreaseTimeout: 60 })).toEqual([
      'Gas increase timeout is set to less than 90 seconds. This may lead to high gas usage',
    ])
  })

  test('warns when the gas increase factor is over 1.5', () => {
    expect(gasWarnings({ gasIncreaseFactor: 2 })).toEqual([
      'Gas increase factor is set to > 1.5. This may lead to high gas usage',
    ])
  })
})
