export const isIP = (text) => (/^\d{1,3}(\.\d{1,3}){3}$/.test(text) ? 4 : /^[\da-f:]+$/i.test(text) && text.includes(':') ? 6 : 0)
export class BlockList {
  addAddress() {}
  addRange() {}
  addSubnet() {}
  check() {
    return false
  }
}
