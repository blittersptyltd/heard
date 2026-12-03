import type { Meta, StoryObj } from '@storybook/nextjs-vite'

const meta = { title: 'Heard/Forms/Select' } satisfies Meta
export default meta
export const SingleChoice: StoryObj = {
  render: () => (
    <label className="grid max-w-sm gap-2">
      Context delivery
      <select className="min-h-11 rounded-lg border bg-background px-3 text-base">
        <option>Compact local card</option>
        <option>On demand</option>
      </select>
    </label>
  ),
}
