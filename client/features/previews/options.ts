import { t } from '../../app/i18n.ts'
import { optionWords, type PublishOptions } from '../../../shared/publish.ts'

/** What somebody chose for the network, as short sentences. The name of a category is one of our texts and gets its translation too. */
export const optionTexts = (options: PublishOptions): string[] => optionWords(options).map(([text, vars]) => t(text, vars?.name ? { ...vars, name: t(vars.name) } : vars))
