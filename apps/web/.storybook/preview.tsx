import type { Preview } from '@storybook/nextjs-vite'
import '../src/app/globals.css'
const preview: Preview = {
  parameters: {
    layout: 'fullscreen',
    nextjs: { appDirectory: true },
    a11y: { test: 'error' },
    viewport: {
      options: {
        phone: { name: 'Phone', styles: { width: '390px', height: '844px' } },
        tablet: { name: 'iPad portrait', styles: { width: '820px', height: '1180px' } },
        landscape: { name: 'iPad landscape', styles: { width: '1180px', height: '820px' } },
        laptop: { name: 'Desktop 1280', styles: { width: '1280px', height: '800px' } },
        desktop: { name: 'Desktop', styles: { width: '1440px', height: '1000px' } },
      },
    },
  },
  globalTypes: {
    theme: {
      description: 'Appearance',
      toolbar: { icon: 'circlehollow', items: ['light', 'dark'] },
    },
  },
  initialGlobals: { theme: 'light' },
  decorators: [
    (Story, context) => (
      <div
        className={context.globals.theme === 'dark' ? 'dark' : ''}
        style={{ background: 'var(--background)', color: 'var(--foreground)', minHeight: '100vh' }}
      >
        <Story />
      </div>
    ),
  ],
}
export default preview
