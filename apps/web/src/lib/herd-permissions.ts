export const herdPermissions = {
  publish: 'Publish posts as me',
  edit: 'Edit my posts',
  image: 'Change group image',
  details: 'Update group details',
  rules: 'Manage group rules',
  members: 'Manage membership',
  moderate: 'Moderate content',
} as const
export type HerdPermission = keyof typeof herdPermissions
export type HerdGrants = Partial<Record<HerdPermission, string[]>>
export function selectedHerds(grants: HerdGrants) {
  return [...new Set(Object.values(grants).flat())]
}
