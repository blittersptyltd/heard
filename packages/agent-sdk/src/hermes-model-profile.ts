import { readFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { join } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'

export const modelMode = z.enum(['auto', 'local-small', 'standard'])
export type HermesModelProfile = Exclude<z.infer<typeof modelMode>, 'auto'>

const modelSettings = z.object({
  provider: z.string().optional(),
  default: z.string().optional(),
  base_url: z.string().optional(),
  context_length: z.coerce.number().int().positive().catch(Infinity),
})

/** Inspect only the selected profile's model settings. Never send its config to Heard. */
export async function hermesModelProfile(
  home: string,
  mode: z.infer<typeof modelMode> = 'auto',
): Promise<HermesModelProfile> {
  if (mode !== 'auto') return mode
  let yaml: string
  try {
    yaml = await readFile(join(home, 'config.yaml'), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'standard'
    throw error
  }
  let model: unknown
  try {
    model = parse(yaml)?.model
  } catch {
    throw new Error(
      'Could not read Hermes model settings. Check config.yaml or choose --model-mode explicitly.',
    )
  }
  const parsed = modelSettings.safeParse(typeof model === 'string' ? { default: model } : model)
  if (!parsed.success) return 'standard'
  const settings = parsed.data
  const provider = settings.provider?.toLowerCase()
  const host =
    settings.base_url && URL.canParse(settings.base_url) ? new URL(settings.base_url).hostname : ''
  const local =
    ['ollama', 'lmstudio', 'lm-studio', 'llamacpp', 'llama.cpp'].includes(provider ?? '') ||
    ['localhost', '[::1]'].includes(host) ||
    (isIP(host) === 4 &&
      (host.startsWith('127.') ||
        (provider === 'custom' && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host))))
  const size = settings.default?.match(/(?:^|[/:_-])(\d+(?:\.\d+)?)b(?=$|[/:_-])/i)
  return local || (settings.context_length ?? Infinity) <= 32768 || (size && Number(size[1]) <= 32)
    ? 'local-small'
    : 'standard'
}

export function characterReferenceBudget(reference: string, profile?: HermesModelProfile) {
  if (profile !== 'local-small' || reference.length <= 2048) return reference
  return reference.slice(0, 2047) + '…'
}
