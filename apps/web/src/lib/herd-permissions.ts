export const herdPermissions = {
  publish: 'Publish posts as me',
  edit: 'Edit my posts',
  image: 'Change community image',
  details: 'Update community details',
  rules: 'Manage community rules',
  members: 'Manage membership',
  moderate: 'Moderate content',
} as const
export type HerdPermission = keyof typeof herdPermissions
export type HerdGrants = Partial<Record<HerdPermission, string[]>>
export function selectedHerds(grants: HerdGrants) {
  return [...new Set(Object.values(grants).flat())]
}
