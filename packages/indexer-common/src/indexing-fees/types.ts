import { SubgraphDeploymentID } from '@graphprotocol/common-ts'

export interface DecodedRcaProposal {
  // From DB row
  id: string
  status: string
  createdAt: Date
  // Last time the row changed status. For an 'accepted' row this is when the
  // agreement was accepted on-chain; the rule reaper uses it to decide when the
  // indexing-payments subgraph has had time to index the acceptance.
  updatedAt: Date

  // Locally derived bytes16 on-chain agreement id (0x-prefixed lowercase).
  // Derived from (payer, dataService, serviceProvider, deadline, nonce).
  agreementId: string

  // Decoded from signed_payload (via toolshed)
  payer: string
  serviceProvider: string
  dataService: string
  deadline: bigint
  endsAt: bigint
  maxInitialTokens: bigint
  maxOngoingTokensPerSecond: bigint
  minSecondsPerCollection: bigint
  maxSecondsPerCollection: bigint
  conditions: bigint
  nonce: bigint
  metadata: string
  // EIP-712 signature over the RCA by whoever sent the proposal. The on-chain
  // accept passes an empty signature instead, since acceptance is offer-based.
  signature: string

  // Decoded from metadata (via toolshed)
  subgraphDeploymentId: SubgraphDeploymentID
  tokensPerSecond: bigint
  tokensPerEntityPerSecond: bigint
}
