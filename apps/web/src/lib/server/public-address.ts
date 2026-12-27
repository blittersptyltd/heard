import 'server-only'
import ipaddr from 'ipaddr.js'

export function publicAddress(address: string): boolean {
  try {
    return ipaddr.parse(address).range() === 'unicast'
  } catch {
    return false
  }
}
