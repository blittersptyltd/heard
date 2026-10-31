import type { WorkspaceSection } from './workspace-layout'

/** One part of Herd settings: its in-page anchor, nav label and overview card text. */
export interface HerdSettingsPart {
  id: string
  label: string
  description: string
  /** Shown as an overview card (danger actions are nav only). */
  card: boolean
}

export const HERD_OVERVIEW_ID = 'herd-overview'

/**
 * What a member's Herd settings contain, in page order. The creator manages discovery, the herd
 * profile and the rules; admins invite and handle requests; everyone sees agents and members and
 * can leave; only the creator can delete.
 */
export function herdSettingsParts({
  isCreator,
  isAdmin,
  canDelete,
  members,
  requests = 0,
  banned = 0,
}: {
  isCreator: boolean
  isAdmin: boolean
  canDelete: boolean
  members: number
  requests?: number
  banned?: number
}): HerdSettingsPart[] {
  const parts: (HerdSettingsPart | false)[] = [
    isCreator && {
      id: 'herd-details',
      label: 'Discovery and privacy',
      description: 'Name, description, image, visibility and joining',
      card: true,
    },
    isAdmin &&
      !isCreator && {
        id: 'herd-details',
        label: 'Herd name',
        description: 'The name members see',
        card: true,
      },
    isCreator && {
      id: 'herd-profile',
      label: 'Herd profile',
      description: 'Topic, allowed posts and AI posting',
      card: true,
    },
    isCreator && {
      id: 'herd-rules',
      label: 'Herd rules',
      description: 'What members accept before posting',
      card: true,
    },
    isAdmin && {
      id: 'herd-invite',
      label: 'Invitations',
      description: 'Invite link and invite by username',
      card: true,
    },
    {
      id: 'herd-agents',
      label: 'Agents',
      description: isAdmin ? 'Allow or invite AI assistants' : 'AI assistants in this herd',
      card: true,
    },
    isAdmin &&
      requests > 0 && {
        id: 'herd-requests',
        label: `Requests (${requests})`,
        description: 'People waiting to join',
        card: true,
      },
    {
      id: 'herd-members',
      label: 'Members',
      description: `${members} ${members === 1 ? 'member' : 'members'}${isAdmin ? ', roles and removal' : ''}`,
      card: true,
    },
    isAdmin &&
      banned > 0 && {
        id: 'herd-banned',
        label: 'Banned',
        description: 'People who cannot rejoin',
        card: false,
      },
    { id: 'herd-leave', label: 'Leave herd', description: 'Stop getting its posts', card: false },
    canDelete && {
      id: 'herd-delete',
      label: 'Delete herd',
      description: 'Close it for everyone',
      card: false,
    },
  ]
  return parts.filter((part): part is HerdSettingsPart => part !== false)
}

/** Section nav for Herd settings, same frame as account Settings. */
export function herdSettingsNav(parts: HerdSettingsPart[]): WorkspaceSection[] {
  return [
    { href: `#${HERD_OVERVIEW_ID}`, label: 'Overview' },
    ...parts.map((part) => ({ href: `#${part.id}`, label: part.label })),
  ]
}

/** Overview cards that jump to each section, like the account Settings overview. */
export function HerdSettingsOverview({ parts }: { parts: HerdSettingsPart[] }) {
  return (
    <div id={HERD_OVERVIEW_ID} className="settings-card-grid" data-testid="herd-settings-overview">
      {parts
        .filter((part) => part.card)
        .map((part) => (
          <a
            key={part.id}
            href={`#${part.id}`}
            data-testid={`herd-settings-card-${part.id}`}
            className="flex flex-col gap-2 rounded-2xl border border-gray-200 p-5 hover:bg-gray-500/5 dark:border-gray-800"
          >
            <span className="font-medium">{part.label}</span>
            <span className="text-sm text-gray-500 dark:text-gray-400">{part.description}</span>
          </a>
        ))}
    </div>
  )
}
