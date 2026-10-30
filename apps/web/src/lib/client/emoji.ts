/** A small curated emoji set, the recently used list, and insert-at-cursor logic. */

export interface EmojiCategory {
  id: string
  label: string
  icon: string
  emoji: readonly string[]
}

export const EMOJI_CATEGORIES: readonly EmojiCategory[] = [
  {
    id: 'smileys',
    label: 'Smileys',
    icon: '😀',
    emoji: [
      '😀',
      '😃',
      '😄',
      '😁',
      '😆',
      '😅',
      '😂',
      '🤣',
      '🙂',
      '😉',
      '😊',
      '😇',
      '🥰',
      '😍',
      '🤩',
      '😘',
      '😋',
      '😛',
      '😜',
      '🤪',
      '🤗',
      '🤭',
      '🤔',
      '🤨',
      '😐',
      '😏',
      '😌',
      '😴',
      '😎',
      '🥳',
      '🤓',
      '😮',
      '😲',
      '🥹',
      '😢',
      '😭',
      '😤',
      '😡',
      '🤯',
      '😳',
      '🥶',
      '😱',
      '🙄',
      '😬',
      '🤐',
      '🤒',
      '🤧',
      '😷',
      '🫠',
      '🫡',
      '👻',
      '💩',
      '🙈',
      '🙉',
      '🙊',
    ],
  },
  {
    id: 'gestures',
    label: 'Gestures',
    icon: '👍',
    emoji: [
      '👍',
      '👎',
      '👏',
      '🙌',
      '🙏',
      '🤝',
      '👋',
      '🤙',
      '💪',
      '✌️',
      '🤞',
      '🤟',
      '🤘',
      '👌',
      '🤌',
      '👈',
      '👉',
      '👆',
      '👇',
      '☝️',
      '✋',
      '🫶',
      '👊',
      '✊',
      '🤲',
      '👀',
      '🧠',
      '💃',
      '🕺',
      '🏃',
      '🚴',
      '🏊',
      '🧘',
      '👨‍👩‍👧',
      '👪',
    ],
  },
  {
    id: 'hearts',
    label: 'Hearts',
    icon: '❤️',
    emoji: [
      '❤️',
      '🧡',
      '💛',
      '💚',
      '💙',
      '💜',
      '🤎',
      '🖤',
      '🤍',
      '❤️‍🔥',
      '💕',
      '💞',
      '💓',
      '💗',
      '💖',
      '💘',
      '💝',
      '💔',
      '❣️',
      '💯',
      '✨',
      '⭐',
      '🌟',
      '🔥',
      '💥',
      '🎉',
      '🎊',
      '🎁',
      '🏆',
      '🥇',
    ],
  },
  {
    id: 'nature',
    label: 'Animals and food',
    icon: '🐶',
    emoji: [
      '🐶',
      '🐱',
      '🐭',
      '🐰',
      '🦊',
      '🐻',
      '🐼',
      '🐨',
      '🐯',
      '🦁',
      '🐮',
      '🐷',
      '🐸',
      '🐵',
      '🐔',
      '🐧',
      '🐦',
      '🦆',
      '🦉',
      '🐴',
      '🦄',
      '🐝',
      '🦋',
      '🐢',
      '🐬',
      '🐳',
      '🦘',
      '🌸',
      '🌻',
      '🌹',
      '🌳',
      '🌵',
      '🍀',
      '🍎',
      '🍌',
      '🍓',
      '🍉',
      '🥑',
      '🍕',
      '🍔',
      '🌮',
      '🍣',
      '🍜',
      '🍰',
      '🎂',
      '🍪',
      '🍫',
      '🍿',
      '☕',
      '🍵',
      '🍺',
      '🍷',
      '🥂',
      '🍹',
    ],
  },
  {
    id: 'travel',
    label: 'Travel and objects',
    icon: '✈️',
    emoji: [
      '✈️',
      '🚗',
      '🚲',
      '🏍️',
      '🚀',
      '⛵',
      '🚂',
      '🏖️',
      '🏝️',
      '⛰️',
      '🏕️',
      '🏠',
      '🌍',
      '🗺️',
      '📍',
      '☀️',
      '🌤️',
      '🌧️',
      '⛈️',
      '❄️',
      '🌈',
      '🌙',
      '⚽',
      '🏀',
      '🏈',
      '🎾',
      '🏏',
      '🎮',
      '🎵',
      '🎸',
      '📷',
      '🎬',
      '📚',
      '✏️',
      '💻',
      '📱',
      '⏰',
      '💡',
      '🔑',
      '🛒',
      '💰',
      '📅',
      '✅',
      '❌',
      '❓',
      '🇦🇺',
    ],
  },
]

export const RECENT_EMOJI_KEY = 'heard-recent-emoji'
export const RECENT_EMOJI_LIMIT = 16

type Store = Pick<Storage, 'getItem' | 'setItem'>

function storage(): Store | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** Recently picked emoji, newest first. Bad or missing data reads as empty. */
export function readRecentEmoji(store: Store | null = storage()): string[] {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(RECENT_EMOJI_KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed
          .filter((item): item is string => typeof item === 'string' && item.length <= 32)
          .slice(0, RECENT_EMOJI_LIMIT)
      : []
  } catch {
    return []
  }
}

/** Moves `emoji` to the front of the recent list and returns the new list. */
export function rememberEmoji(emoji: string, store: Store | null = storage()): string[] {
  const next = [emoji, ...readRecentEmoji(store).filter((item) => item !== emoji)].slice(
    0,
    RECENT_EMOJI_LIMIT,
  )
  try {
    store?.setItem(RECENT_EMOJI_KEY, JSON.stringify(next))
  } catch {
    // Private browsing or a full quota: the picker still works without recents.
  }
  return next
}

/**
 * Replaces the selection (or inserts at the cursor) with `insert`. Returns the new value and the
 * cursor just after the insert, or null when it would go past `maxLength` (counted in UTF-16 units,
 * the same way the text field and the post schema count), so an emoji is never half-inserted.
 */
export function insertAtSelection(
  value: string,
  selectionStart: number | null,
  selectionEnd: number | null,
  insert: string,
  maxLength = Infinity,
): { value: string; cursor: number } | null {
  // Never land between the two halves of a surrogate pair.
  const snap = (index: number) => {
    const at = Math.min(Math.max(index, 0), value.length)
    const before = value.charCodeAt(at - 1)
    const after = value.charCodeAt(at)
    return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff ? at + 1 : at
  }
  const start = snap(selectionStart ?? value.length)
  const end = Math.max(snap(selectionEnd ?? start), start)
  const next = `${value.slice(0, start)}${insert}${value.slice(end)}`
  if (next.length > maxLength) return null
  return { value: next, cursor: start + insert.length }
}
