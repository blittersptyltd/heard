export type Appearance = 'light' | 'dark' | 'auto'

export const APPEARANCE_KEY = 'heard.appearance'
export const DARK_BACKGROUND = '#030712'
export const LIGHT_BACKGROUND = '#ffffff'

export function parseAppearance(value: string | null | undefined): Appearance {
  return value === 'light' || value === 'dark' ? value : 'auto'
}

// Runs in the head before content paints. Only fixed application constants are
// interpolated here; stored values are validated inside the script.
export const appearanceScript = `(() => {
  let choice = 'auto';
  try {
    const saved = localStorage.getItem(${JSON.stringify(APPEARANCE_KEY)});
    if (saved === 'light' || saved === 'dark') choice = saved;
  } catch {}
  const dark = choice === 'dark' || (choice === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  const root = document.documentElement;
  root.dataset.appearance = choice;
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
})();`
