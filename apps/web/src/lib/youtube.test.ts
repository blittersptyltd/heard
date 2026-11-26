import { expect, it } from 'vitest'
import { youtubeEmbedUrl, youtubeVideoId } from './youtube'
it.each([
  'https://youtube.com.evil.test/watch?v=6kadyV1GkcE',
  'javascript:alert(1)',
  'https://youtube.com@evil.test/watch?v=6kadyV1GkcE',
  'https://youtu.be:444/6kadyV1GkcE',
  'invalid',
])('rejects unsafe or non-YouTube embed %s', (value) => {
  expect(youtubeVideoId(value)).toBeUndefined()
  expect(youtubeEmbedUrl(value)).toBeUndefined()
})
it.each([
  ['?t=90', 90],
  ['?t=1m30s', 90],
  ['#t=1h2m3s', 3723],
  ['?start=42', 42],
])('retains start time %s', (suffix, time) => {
  expect(youtubeEmbedUrl(`https://youtu.be/6kadyV1GkcE${suffix}`)).toBe(
    `https://www.youtube-nocookie.com/embed/6kadyV1GkcE?autoplay=1&playsinline=1&start=${time}`,
  )
})
it('drops caller player options and malformed timestamps', () => {
  expect(
    youtubeEmbedUrl('https://youtu.be/6kadyV1GkcE?t=bad&origin=https://evil.test&controls=0'),
  ).toBe('https://www.youtube-nocookie.com/embed/6kadyV1GkcE?autoplay=1&playsinline=1')
})
