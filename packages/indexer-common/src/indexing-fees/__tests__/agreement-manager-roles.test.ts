import { ethers } from 'ethers'
import { createLogger } from '@graphprotocol/common-ts'
import { AgreementManagerRoles } from '../agreement-manager-roles'
import { SubgraphClient } from '../../subgraph-client'

const logger = createLogger({
  name: 'AgreementManagerRoles Test',
  async: false,
  level: 'error',
})

const MANAGER = '0xAbCdEf0000000000000000000000000000000001'
const OTHER_MANAGER = '0xAbCdEf0000000000000000000000000000000002'
const STRANGER = '0x9999999999999999999999999999999999999999'

const holders = (accounts: string[], firstId = 0) => ({
  data: {
    roleAssignments: accounts.map((account, i) => ({
      id: String(firstId + i),
      account: account.toLowerCase(),
    })),
  },
})

function subgraphAnswering(...responses: unknown[]) {
  const query = jest.fn()
  for (const response of responses) {
    query.mockResolvedValueOnce(response)
  }
  return { subgraph: { query } as unknown as SubgraphClient, query }
}

describe('AgreementManagerRoles', () => {
  let now: number
  beforeEach(() => {
    now = 1_000_000
    jest.spyOn(Date, 'now').mockImplementation(() => now)
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  test('asks for active holders of the agreement manager role and matches any address case', async () => {
    const { subgraph, query } = subgraphAnswering(holders([MANAGER]))
    const roles = new AgreementManagerRoles(subgraph, logger)

    expect(await roles.isManager(MANAGER.toUpperCase().replace('0X', '0x'))).toBe(true)
    expect(await roles.isManager(STRANGER)).toBe(false)
    expect(query).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ role: ethers.id('AGREEMENT_MANAGER_ROLE') }),
    )
  })

  test('reads every page of holders', async () => {
    const { subgraph, query } = subgraphAnswering(
      holders([MANAGER, OTHER_MANAGER]),
      holders([STRANGER], 2),
    )
    const roles = new AgreementManagerRoles(subgraph, logger, 2)

    expect(await roles.isManager(STRANGER)).toBe(true)
    expect(query).toHaveBeenCalledTimes(2)
    expect(query.mock.calls[1][1]).toMatchObject({ last: '1' })
  })

  test('reuses the holders it read until the next refresh', async () => {
    const { subgraph, query } = subgraphAnswering(holders([MANAGER]), holders([]))
    const roles = new AgreementManagerRoles(subgraph, logger)

    await roles.isManager(MANAGER)
    now += 60_000
    expect(await roles.isManager(MANAGER)).toBe(true)
    expect(query).toHaveBeenCalledTimes(1)

    now += 10 * 60_000
    expect(await roles.isManager(MANAGER)).toBe(false)
    expect(query).toHaveBeenCalledTimes(2)
  })

  test('keeps the last holders it read when a refresh fails, for a while', async () => {
    const failure = { error: new Error('subgraph unavailable') }
    const { subgraph } = subgraphAnswering(holders([MANAGER]), failure, failure)
    const roles = new AgreementManagerRoles(subgraph, logger)

    await roles.isManager(MANAGER)
    now += 10 * 60_000
    expect(await roles.isManager(MANAGER)).toBe(true)

    // A list this old may still name a manager whose role was revoked since
    now += 10 * 60_000
    expect(await roles.isManager(MANAGER)).toBe(false)
  })

  test('trusts nobody until the holders have been read', async () => {
    const { subgraph } = subgraphAnswering(
      Promise.reject(new Error('connection refused')),
    )
    const roles = new AgreementManagerRoles(subgraph, logger)

    expect(await roles.isManager(MANAGER)).toBe(false)
  })
})
