import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient } from '@heard/core'
import { useContentWarnings, useCoverSensitiveMedia } from '@/lib/client/use-content-warnings'
import { PostDisclosure, PostDisclosureScope } from './post-disclosure'
import { PostVisibilitySettings } from './post-visibility-settings'

function fixture(fail: boolean) {
  type Listener = (event: { getType: () => string }) => void
  const listeners = new Set<Listener>()
  const settings = new Map<string, object>()
  return {
    matrix: {
      on: (_: string, listener: Listener) => listeners.add(listener),
      off: (_: string, listener: Listener) => listeners.delete(listener),
      getAccountData: (type: string) =>
        settings.has(type) ? { getContent: () => settings.get(type) } : undefined,
      setAccountData: async (type: string, next: object) => {
        if (fail) throw new Error('Save failed')
        settings.set(type, next)
        for (const listener of listeners) listener({ getType: () => type })
      },
    },
  } as unknown as HeardClient
}

function Preview({ fail = false }: { fail?: boolean }) {
  const [heard] = useState(() => fixture(fail))
  const enabled = useContentWarnings(heard)
  const coverSensitiveMedia = useCoverSensitiveMedia(heard)
  return (
    <main className="settings-page mx-auto max-w-4xl space-y-6 p-4">
      <PostVisibilitySettings heard={heard} />
      <PostDisclosureScope coverSensitiveMedia={coverSensitiveMedia} warningsEnabled={enabled}>
        <PostDisclosure contentWarning="Season finale">The winning team was Blue.</PostDisclosure>
        <PostDisclosure contentWarning="Race photos" sensitive caption="Race day" photoCount={1}>
          Photo revealed
        </PostDisclosure>
      </PostDisclosureScope>
    </main>
  )
}

export default {
  title: 'Heard/Settings/Post visibility',
  component: Preview,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Preview>
export const Default: StoryObj<typeof Preview> = {}
export const SaveError: StoryObj<typeof Preview> = { args: { fail: true } }
