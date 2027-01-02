'use client'
import { createContext, useContext, useState, type ReactNode } from 'react'

export interface Branch<T> {
  id: string
  parentId?: string | null
  name: string
  item: T
}

// The input is chronological. Group siblings without reordering them. Walk iteratively
// so a very deep or malformed federated thread cannot exhaust the stack.
export function threadRows<T>(items: Branch<T>[]) {
  const byId = new Map(items.map((item) => [item.id, item]))
  const roots: Branch<T>[] = []
  const children = new Map<string, Branch<T>[]>()
  for (const node of byId.values()) {
    const id = node.parentId
    if (!id || id === node.id || !byId.has(id)) roots.push(node)
    else {
      const group = children.get(id) ?? []
      group.push(node)
      children.set(id, group)
    }
  }
  type Row = { node: Branch<T>; depth: number; parent?: Branch<T>; descendants: number }
  const rows: Row[] = []
  const seen = new Set<string>()
  for (const root of [...roots, ...byId.values()]) {
    const stack: Row[] = [{ node: root, depth: 0, descendants: 0 }]
    while (stack.length) {
      const row = stack.pop()!
      if (seen.has(row.node.id)) continue
      seen.add(row.node.id)
      rows.push(row)
      const group = children.get(row.node.id) ?? []
      for (let i = group.length - 1; i >= 0; i--)
        stack.push({ node: group[i]!, depth: row.depth + 1, parent: row.node, descendants: 0 })
    }
  }
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!
    let end = i + 1
    while (end < rows.length && rows[end]!.depth > row.depth) end += 1 + rows[end]!.descendants
    row.descendants = end - i - 1
  }
  return rows
}

const action =
  'min-h-11 min-w-11 rounded-lg px-2 text-sm font-medium hover:bg-black/5 focus-visible:outline-2 dark:hover:bg-white/10'
const Controls = createContext<{ collapse: ReactNode; reply: ReactNode } | null>(null)

export function ReplyIcon() {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 4 3 10l6 6M3 10h10a8 8 0 0 1 8 8v2" />
    </svg>
  )
}

export function CommentActions({ children }: { children?: ReactNode }) {
  const controls = useContext(Controls)
  if (!controls?.collapse && !controls?.reply && !children) return null
  return (
    <div className="thread-actions">
      {controls?.collapse}
      {controls?.reply}
      {children}
    </div>
  )
}

export function CommentThread<T>({
  items,
  onReply,
  disabled,
  children,
  canReply,
}: {
  items: Branch<T>[]
  onReply?: (node: Branch<T>) => void
  disabled?: boolean
  canReply?: (item: T) => boolean
  children: (item: T) => ReactNode
}) {
  const [closed, setClosed] = useState(new Set<string>())
  const rows = threadRows(items)
  if (!rows.length) return null
  const hiddenRows = new Set<string>()
  let hiddenUntil = 0
  for (const [index, { node, descendants }] of rows.entries()) {
    if (index < hiddenUntil) hiddenRows.add(node.id)
    else if (closed.has(node.id)) hiddenUntil = index + descendants + 1
  }
  return (
    <div className="comment-tree">
      {rows.map(({ node, parent, depth, descendants }) => {
        const hidden = hiddenRows.has(node.id)
        const folded = closed.has(node.id)

        const count = descendants + (descendants === 1 ? ' reply' : ' replies')
        function toggle() {
          setClosed((previous) => {
            const next = new Set(previous)
            if (next.has(node.id)) next.delete(node.id)
            else next.add(node.id)
            return next
          })
        }
        const collapse = descendants > 0 && (
          <button
            type="button"
            className="thread-toggle"
            aria-expanded={!folded}
            aria-label={(folded ? 'Show ' : 'Hide ') + count}
            onClick={toggle}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden="true"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d={folded ? 'm4 6 4 4 4-4' : 'm4 10 4-4 4 4'} />
            </svg>
            {count}
          </button>
        )
        const reply = onReply && (!canReply || canReply(node.item)) && (
          <button
            type="button"
            className="thread-reply"
            disabled={disabled}
            aria-label={'Reply to ' + node.name}
            onClick={() => {
              if (folded) toggle()
              onReply(node)
            }}
          >
            <ReplyIcon /> Reply
          </button>
        )
        return (
          <div
            key={node.id}
            data-depth={depth}
            data-comment-id={node.id}
            hidden={hidden}
            data-indent={Math.min(depth, 4)}
            className="thread-entry"
          >
            {parent && (
              <span className={depth > 4 ? 'thread-parent' : 'sr-only'}>
                In reply to {parent.name}
              </span>
            )}
            <Controls.Provider value={{ collapse, reply }}>{children(node.item)}</Controls.Provider>
          </div>
        )
      })}
    </div>
  )
}

export function ReplyTarget({
  name,
  cancel,
  disabled,
}: {
  name: string
  cancel: () => void
  disabled: boolean
}) {
  return (
    <div className="flex w-full min-w-0 items-center justify-between gap-2 rounded-xl bg-gray-100 ps-3 text-sm dark:bg-gray-800">
      <span role="status" className="min-w-0 [overflow-wrap:anywhere]">
        Replying to <strong>{name}</strong>
      </span>
      <button
        type="button"
        disabled={disabled}
        className={action}
        aria-label="Cancel reply"
        onClick={cancel}
      >
        Cancel
      </button>
    </div>
  )
}
