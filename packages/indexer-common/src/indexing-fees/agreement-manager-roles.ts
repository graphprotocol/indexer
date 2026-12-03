import gql from 'graphql-tag'
import { ethers } from 'ethers'
import { Logger } from '@graphprotocol/common-ts'
import { SubgraphClient } from '../subgraph-client'

// The role id the indexing-payments subgraph records, the keccak256 of the role name
export const AGREEMENT_MANAGER_ROLE = ethers.id('AGREEMENT_MANAGER_ROLE')

const ROLE_HOLDERS_QUERY = gql`
  query AgreementManagerRoles($role: Bytes!, $first: Int!, $last: ID!) {
    roleAssignments(
      first: $first
      orderBy: id
      orderDirection: asc
      where: { id_gt: $last, role: $role, active: true }
    ) {
      id
      account
    }
  }
`

const ROLE_PAGE_SIZE = 1000
const REFRESH_INTERVAL_MS = 5 * 60_000
const RETRY_AFTER_FAILURE_MS = 30_000

interface RoleAssignment {
  id: string
  account: string
}

// Who holds AGREEMENT_MANAGER_ROLE, read from the indexing-payments subgraph and
// cached between refreshes. indexer-rs admits proposals by the same role.
export class AgreementManagerRoles {
  private holders: Set<string> | undefined
  private nextRefreshAt = 0

  constructor(
    private subgraph: SubgraphClient,
    private logger: Logger,
    private pageSize = ROLE_PAGE_SIZE,
  ) {}

  async isManager(address: string): Promise<boolean> {
    if (Date.now() >= this.nextRefreshAt) {
      await this.refresh()
    }
    return this.holders?.has(address.toLowerCase()) ?? false
  }

  private async refresh(): Promise<void> {
    try {
      this.holders = await this.fetchHolders()
      this.nextRefreshAt = Date.now() + REFRESH_INTERVAL_MS
    } catch (error) {
      // Keep the last holders read; until a first read succeeds, nobody is a manager
      this.nextRefreshAt = Date.now() + RETRY_AFTER_FAILURE_MS
      this.logger.warn(
        'Could not read agreement manager roles from the indexing payments subgraph',
        {
          error: error instanceof Error ? error.message : String(error),
          usingLastKnownHolders: this.holders !== undefined,
        },
      )
    }
  }

  private async fetchHolders(): Promise<Set<string>> {
    const holders = new Set<string>()
    let last = ''
    for (;;) {
      const result = await this.subgraph.query<{ roleAssignments?: RoleAssignment[] }>(
        ROLE_HOLDERS_QUERY,
        { role: AGREEMENT_MANAGER_ROLE, first: this.pageSize, last },
      )
      if (result.error) {
        throw result.error
      }
      const page = result.data?.roleAssignments
      if (!page) {
        throw new Error('Response has no roleAssignments')
      }
      for (const assignment of page) {
        holders.add(assignment.account.toLowerCase())
      }
      if (page.length < this.pageSize) {
        return holders
      }
      last = page[page.length - 1].id
    }
  }
}
