import type { Seed } from './kit.ts'

/**
 * One file per part of the dashboard: dev/seed/<part>.ts with `export async function seed(kit: Seed)`. They run in this order,
 * because campaigns need pages, posts need campaigns, and results need posts and orders. The library comes last: it gives the files their
 * real names, and every other part looks them up by the old ones.
 */
export const PARTS = ['pages', 'campaigns', 'posts', 'publish', 'live', 'profit', 'metrics', 'agents', 'library']

export async function seedAll(kit: Seed, parts = PARTS) {
  for (const part of parts) {
    let module: { seed?: (kit: Seed) => unknown }
    try {
      module = await import(`./${part}.ts`)
    } catch (error) {
      if ((error as { code?: string }).code === 'ERR_MODULE_NOT_FOUND' && String(error).includes(`/seed/${part}.ts`)) continue
      throw error
    }
    await module.seed?.(kit)
  }
}
