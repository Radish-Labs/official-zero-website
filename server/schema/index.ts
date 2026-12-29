import { core } from './001-core.ts'
import { content } from './002-content.ts'
import { campaigns } from './003-campaigns.ts'
import { results } from './004-results.ts'
import { agents } from './005-agents.ts'
import { answers } from './006-answers.ts'
import { staff } from './007-staff.ts'

/** Add new steps at the end. Never edit one that has reached a real database. */
export const migrations: { name: string; sql: string }[] = [core, content, campaigns, results, agents, answers, staff]
