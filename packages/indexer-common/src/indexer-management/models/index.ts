import { Sequelize } from 'sequelize'

import { IndexingRuleModels, defineIndexingRuleModels } from './indexing-rule'
import { POIDisputeModels, definePOIDisputeModels } from './poi-dispute'
import { ActionModels, defineActionModels } from './action'

export * from './indexing-rule'
export * from './poi-dispute'
export * from './action'
export * from './pending-rca-proposal'

export type IndexerManagementModels = IndexingRuleModels & POIDisputeModels & ActionModels

export const defineIndexerManagementModels = (
  sequelize: Sequelize,
): IndexerManagementModels =>
  Object.assign(
    {},
    defineIndexingRuleModels(sequelize),
    definePOIDisputeModels(sequelize),
    defineActionModels(sequelize),
  )
