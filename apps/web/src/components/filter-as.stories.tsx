import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient } from '@heard/core'
import { ProfileFilter } from './filter-as'

function Sample({ error = false, remote = false }: { error?: boolean; remote?: boolean }) {
  const [heard] = useState(() => {
    let data: unknown = remote ? { kind: 'automated' } : {}
    return {
      userId: '@viewer:heard.test',
      matrix: {
        getAccountData: () => ({ getContent: () => data }),
        setAccountData: async (_: string, next: unknown) => {
          if (error) throw Error('Offline')
          data = next
        },
      },
    } as unknown as HeardClient
  })
  return (
    <div className="max-w-sm p-4">
      <ProfileFilter
        heard={heard}
        actor={remote ? 'https://town.example/users/news' : '@river:heard.test'}
        label={remote ? '@news@town.example' : 'River'}
      />
    </div>
  )
}
export default { title: 'Heard/Personal account filters', component: Sample } satisfies Meta<
  typeof Sample
>
export const HeardProfile: StoryObj<typeof Sample> = {}
export const FediverseOverride: StoryObj<typeof Sample> = { args: { remote: true } }
export const SaveError: StoryObj<typeof Sample> = { args: { error: true } }
