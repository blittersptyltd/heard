/** Rolling windows per agent account: a burst cap and an hourly cap. */
export const READ_LINK_LIMITS = [
  { name: 'minute', limit: 10, seconds: 60 },
  { name: 'hour', limit: 60, seconds: 3600 },
] as const
