import c from '../../../../packages/game-data/catalog.json'
import {createDefaultPlan} from '../../../../packages/domain/defaults'
console.log(JSON.stringify(createDefaultPlan(c).settings.resourceWeights))
