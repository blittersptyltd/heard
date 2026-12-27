import 'server-only'

// Keep the full HTML parser off the inbox startup path for reactions and
// withdrawals. Both callers also parse notes synchronously outside the inbox.
export function plainText(html: string, limit: number, keepLinks = false) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { load } = require('cheerio') as typeof import('cheerio')
  const $ = load(html, {}, false)
  $('script,style,template').remove()
  if (keepLinks) {
    $('a[href]').each((_, element) => {
      const a = $(element)
      if (a.is('.mention,.hashtag,[rel~="tag"]')) return
      const href = a.attr('href') ?? ''
      if (!/^https?:\/\//i.test(href) || href.length > 2048 || /\s/.test(href)) return
      const url = URL.parse(href)
      if (!url || url.username || url.password) return
      // Mastodon hides parts of long URLs inside spans. Preserve named links as text too.
      const label = a.text().trim()
      a.text(
        !label || /^https?:\/\//i.test(label) || a.find('.ellipsis,.invisible').length
          ? href
          : label + ' ' + href,
      )
    })
  }
  $('br').replaceWith('\n')
  $('p').append('\n\n')
  return $.root().text().trim().slice(0, limit)
}
