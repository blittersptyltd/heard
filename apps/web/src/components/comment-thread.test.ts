import { expect, it } from 'vitest'
import { threadRows } from './comment-thread'
const node = (id: string, parentId?: string) => ({ id, parentId, name: id, item: id })
it('keeps siblings chronological and counts all descendants even when a child arrived first', () => {
  const rows = threadRows([node('c', 'b'), node('a'), node('d'), node('b', 'a'), node('e', 'a')])
  expect(rows.map(({ node, depth, descendants }) => [node.id, depth, descendants])).toEqual([
    ['a', 0, 3],
    ['b', 1, 1],
    ['c', 2, 0],
    ['e', 1, 0],
    ['d', 0, 0],
  ])
})
it('keeps orphans readable and cuts cycles and duplicate IDs', () => {
  const rows = threadRows([
    node('b', 'c'),
    node('c', 'b'),
    node('a', 'gone'),
    node('a', 'gone'),
    node('d', 'd'),
  ])
  expect(rows.map((r) => r.node.id)).toEqual(['a', 'd', 'b', 'c'])
})
it('does not recurse on long discussions', () => {
  const rows = threadRows(Array.from({ length: 10000 }, (_, i) => node(String(i), String(i - 1))))
  expect(rows[0]?.descendants).toBe(9999)
  expect(rows.at(-1)?.depth).toBe(9999)
})
