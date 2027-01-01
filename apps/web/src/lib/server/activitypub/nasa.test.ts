import { expect, it } from 'vitest'
import { publicAuthor } from './subscriptions'
import { profileDetails } from './remote-media'

// Live, read-only integration check. No Matrix session, follow or post required.
it.runIf(process.env.HEARD_TEST_NASA === '1')(
  'classifies the public NASA Mastodon feed as automated',
  async () => {
    const actor = 'https://social.beachcom.org/users/nasa'
    const author = await publicAuthor(actor)
    expect(author).toMatchObject({
      name: 'NASA',
      username: 'nasa',
      accountType: 'automated',
      nonPerson: true,
    })
    const profile = await profileDetails(actor)
    expect(profile).toMatchObject({
      name: 'NASA',
      username: 'nasa',
      accountType: 'automated',
      nonPerson: true,
    })
  },
  45000,
)
