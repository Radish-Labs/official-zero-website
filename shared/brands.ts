/** The three brands. Ids are also the first part of every address: /zero, /jenang-gemi, /zfit. */
export type BrandId = 'zero' | 'jenang-gemi' | 'zfit'

export type Brand = {
  id: BrandId
  name: string
  /** One or two letters for small squares. */
  mark: string
  /** The website that this brand publishes to and sells on. ZERO and ZFIT share one. */
  site: string
  /** Where structured landing pages and articles live on that website. */
  landingPath: string
  articlePath: string
  /** Campaign ids start with this and never change: ZERO-0012. */
  campaignPrefix: string
  /** Hosts a campaign link may point to without a warning. */
  hosts: string[]
  /** One line for the brand chooser. */
  about: string
}

export const BRANDS: Record<BrandId, Brand> = {
  zero: {
    id: 'zero',
    name: 'ZERO',
    mark: 'Z',
    site: 'https://zerofoods.id',
    landingPath: '/p/',
    articlePath: '/articles/',
    campaignPrefix: 'ZERO',
    hosts: ['zerofoods.id', 'www.zerofoods.id'],
    about: 'Zero sugar sauces and syrups',
  },
  'jenang-gemi': {
    id: 'jenang-gemi',
    name: 'Jenang Gemi',
    mark: 'JG',
    site: 'https://jenanggemi.com',
    landingPath: '/p/',
    articlePath: '/artikel/',
    campaignPrefix: 'JG',
    hosts: ['jenanggemi.com', 'www.jenanggemi.com'],
    about: 'Bubur and jamu',
  },
  zfit: {
    id: 'zfit',
    name: 'ZFIT',
    mark: 'ZF',
    site: 'https://zerofoods.id',
    landingPath: '/p/',
    articlePath: '/articles/',
    campaignPrefix: 'ZFIT',
    hosts: ['zerofoods.id', 'www.zerofoods.id'],
    about: 'Fitness nutrition',
  },
}

export const BRAND_IDS = Object.keys(BRANDS) as BrandId[]
export const isBrand = (value: unknown): value is BrandId => typeof value === 'string' && Object.hasOwn(BRANDS, value)
