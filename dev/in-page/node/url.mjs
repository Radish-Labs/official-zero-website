export const fileURLToPath = (address) => decodeURIComponent(new URL(address).pathname)
export const pathToFileURL = (path) => new URL('file://' + path)
const { URL: Address, URLSearchParams: Query } = globalThis
export { Address as URL, Query as URLSearchParams }
