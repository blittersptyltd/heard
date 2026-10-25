import type { StorybookConfig } from '@storybook/nextjs-vite'
const config: StorybookConfig = {
  stories: ['../src/components/**/*.stories.tsx'],
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y'],
  core: { disableTelemetry: true },
  framework: '@storybook/nextjs-vite',
}
export default config
