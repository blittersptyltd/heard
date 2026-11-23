import { redirect } from 'next/navigation'

/** Keep bookmarked creation links opening the composer over the Herds feed. */
export default function NewHerdPage() {
  redirect('/herds?create=1')
}
