import { SettingsSection } from './workspace-layout'

export function DeveloperResources() {
  return (
    <SettingsSection title="Developer resources" layout="split">
      <div className="flex flex-wrap gap-2">
        <a className="settings-button" href="https://developers.heardme.app/reference">
          API docs
        </a>
        <a className="settings-button" href="https://github.com/blittersptyltd/heard">
          Source code
        </a>
      </div>
    </SettingsSection>
  )
}
