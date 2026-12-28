import { gzipSync as pack, inflateSync } from 'fflate'

export const gzipSync = (data) => Buffer.from(pack(typeof data === 'string' ? Buffer.from(data) : data))
export function inflateRawSync(data, { maxOutputLength = Infinity } = {}) {
  const out = inflateSync(data)
  if (out.length > maxOutputLength) throw new RangeError('Cannot create a Buffer larger than allowed')
  return Buffer.from(out)
}
