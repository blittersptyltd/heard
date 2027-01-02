'use client'

import { useId, useState } from 'react'
import { SettingsSection } from './workspace-layout'

export const hostingIntro = 'Give your family, club or community a Heard server of its own.'

const installer =
  (process.env.HEARD_INSTALLER_ORIGIN ?? '') + '/downloads/heard-server-universal-owner.tar.gz'
const options = {
  cloud: {
    label: 'Cloud',
    target: 'with Supabase, Railway and Vercel',
    path: 'M6 18a4.5 4.5 0 0 1-.3-9 6.5 6.5 0 0 1 12.5 1 4 4 0 0 1 0 8Z',
    title: 'Managed cloud · Recommended',
    about:
      'Let providers run the infrastructure. You’ll need a domain and accounts with Supabase, Railway and Vercel. Hosting fees may apply.',
    finish:
      'Enter your domain. The installer prepares private settings for each provider. Follow deploy/profiles/hosted.md to deploy the services and connect your domain.',
  },
  vps: {
    label: 'VPS',
    target: 'on my standalone Linux VPS',
    path: 'M3 4h18v6H3zM3 14h18v6H3zM7 7h1M7 17h1',
    title: 'One virtual private server',
    about:
      'Run everything on one Linux server with Docker Compose v2 or later. Point your domain and its matrix subdomain at the server and open ports 80 and 443.',
    finish: 'Enter your domain and confirm public access. Verify HTTPS for both domains.',
  },
  local: {
    label: 'Local',
    target: 'on this computer for local use only',
    path: 'M3 4h18v12H3zM12 16v4m-4 0h8',
    title: 'Try Heard on this computer',
    about:
      'Explore Heard without a domain or a hosting bill. You’ll need Docker Compose v2 or later and free ports 3000 and 6167. Only this computer can connect. Federation is off.',
    finish: 'Verify the local services on this computer.',
  },
}
type Hosting = keyof typeof options

function CopyText({ text, kind }: { text: string; kind: 'command' | 'prompt' }) {
  const [feedback, setFeedback] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setFeedback('Copied')
    } catch {
      setFeedback('Select the ' + kind + ' and copy it manually.')
    }
  }
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-gray-100 p-2 pl-4 dark:bg-gray-900">
        {kind === 'command' ? (
          <code className="select-all text-sm wrap-anywhere">{text}</code>
        ) : (
          <p className="pt-2 pr-2 text-sm leading-relaxed select-all wrap-anywhere">{text}</p>
        )}
        <button
          className="settings-button"
          type="button"
          onClick={copy}
          aria-label={'Copy ' + kind}
        >
          {feedback === 'Copied' ? 'Copied' : kind === 'command' ? 'Copy' : 'Copy prompt'}
        </button>
      </div>
      <span role="status" className={feedback === 'Copied' ? 'sr-only' : 'block text-sm'}>
        {feedback}
      </span>
    </div>
  )
}

export function HostYourOwn() {
  const [hosting, setHosting] = useState<Hosting>('cloud')
  const name = useId()
  const option = options[hosting]
  const command = './heard install --' + hosting
  const prompt = `Help me set up a new Heard server ${option.target}. Use the universal installer I downloaded. In the heard-server folder, run ./heard plan --json and read the setup guide. Check the requirements and preview ${command} with --dry-run. Ask before spending money, changing DNS or opening public access. Keep secrets, setup links and invitations out of chat. Let me run the private setup-link command and complete owner enrollment myself. Verify the setup and tell me what remains.`
  return (
    <>
      <SettingsSection
        title="Why host Heard?"
        layout="split"
        description="Heard is open source. As community leader, you run the server. You decide who can join, where your data lives and how you moderate your community."
      >
        <div className="space-y-2 text-sm leading-relaxed">
          <p className="font-medium">Public and private groups</p>
          <p>
            Members can create groups around shared interests, plan events and share resources.
            Group chats stay in Messages.
          </p>
          <p className="font-medium">Your connection to the Fediverse</p>
          <p>
            Give members an address like{' '}
            <strong className="font-medium wrap-anywhere">@alex@social.yourclub.org</strong>. You
            can keep your server private or connect it to the Fediverse so people on Mastodon and
            other servers can follow public posts.
          </p>
          <p className="text-gray-600 dark:text-gray-400">
            A new server starts fresh. Your current account, chats and posts stay here.
          </p>
        </div>
      </SettingsSection>
      <SettingsSection
        title="Choose where to host"
        layout="split"
        description="Pick an option to see what you’ll need. You’re responsible for updates and backups."
      >
        <fieldset className="min-w-0">
          <legend className="sr-only">Hosting option</legend>
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-gray-100 p-1 dark:bg-gray-900">
            {(Object.keys(options) as Hosting[]).map((key) => (
              <label key={key} className="relative cursor-pointer">
                <input
                  type="radio"
                  name={name}
                  className="peer absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
                  checked={hosting === key}
                  value={key}
                  onChange={() => setHosting(key)}
                />
                <span className="flex min-h-11 items-center justify-center gap-2 rounded-lg text-sm text-gray-600 peer-checked:bg-white peer-checked:font-medium peer-checked:text-gray-900 peer-checked:shadow-sm peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-indigo-500 dark:text-gray-300 dark:peer-checked:bg-gray-700 dark:peer-checked:text-white">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    className="hidden size-4 min-[390px]:block"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  >
                    <path d={options[key].path} />
                  </svg>
                  {options[key].label}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div aria-live="polite" className="space-y-1 text-sm leading-relaxed">
          <h3 className="font-medium">{option.title}</h3>
          <p className="text-gray-600 dark:text-gray-400">{option.about}</p>
        </div>
      </SettingsSection>
      <SettingsSection
        title="Get started"
        layout="split"
        description="Use the universal installer on Linux with Node.js 22 or later."
      >
        <div>
          <a
            className="heard-glass-action inline-flex min-h-11 items-center justify-center gap-2 px-4 text-sm"
            href={installer}
            download
          >
            <svg
              aria-hidden="true"
              className="size-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
            </svg>
            Download installer
          </a>
          <span className="ml-3 inline-block text-xs text-gray-600 dark:text-gray-400">
            tar.gz · 21 MB
          </span>
        </div>
        <ol className="list-decimal space-y-3 pl-5 text-sm leading-relaxed">
          <li>
            Extract the archive and open a terminal in the <code>heard-server</code> folder.
          </li>
          <li>
            <p className="mb-2">
              {hosting === 'vps' ? 'Run this command on your VPS.' : 'Run the guided installer.'}
            </p>
            <CopyText key={hosting} text={command} kind="command" />
          </li>
          <li className="wrap-anywhere">{option.finish}</li>
        </ol>
        <p className="text-sm leading-relaxed text-gray-600 dark:text-gray-400">
          After verification, run <code>./heard setup-link --{hosting}</code> in a private terminal.
          {hosting === 'cloud' && ' Run the displayed SQL in your dedicated database first.'} Open
          the private link within 30 minutes to set up your administrator account. Have an
          authenticator ready and save your recovery codes. Keep the link and codes out of chat.
        </p>
        <details className="border-t border-gray-200 pt-1 dark:border-gray-800">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
            Get help from an AI agent
          </summary>
          <CopyText key={hosting} text={prompt} kind="prompt" />
        </details>
      </SettingsSection>
    </>
  )
}
