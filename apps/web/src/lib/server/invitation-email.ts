import 'server-only'

function escape(value: string) {
  return value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )
}
/** Static branding and escaped URL only; applicants' reasons are never copied into email. */
export function invitationEmail(link: URL, support = 'support@heardme.app') {
  const url = escape(link.toString())
  const home = escape(link.origin)
  const contact = escape(support)
  return {
    subject: 'You’re invited to Heard',
    text: `You’re invited to Heard\n\nA place for your people, shared interests and conversations.\n\nJoin Heard:\n${link}\n\nChoose a username and password to get started. This invitation is for one account and expires in seven days.\n\nIf you weren’t expecting this invitation, you can ignore it.\n\nHeard · ${link.origin}\nNeed a hand? ${support}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>You’re invited to Heard</title></head>
<body style="margin:0;padding:24px 12px;background:#f6f4f0;color:#151923;font-family:Arial,Helvetica,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">Your invitation to join Heard is here.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #e4dfd6;border-radius:20px"><tr><td style="padding:32px">
<a href="${home}" style="color:#151923;text-decoration:none;font-size:26px;font-weight:bold"><img src="${home}/icon-192.png" width="40" height="40" alt="" style="vertical-align:middle;border:0;border-radius:20px;margin-right:10px">heard</a>
<h1 style="font-size:28px;line-height:1.25;margin:32px 0 16px">You’re invited.</h1>
<p style="font-size:16px;line-height:1.6;color:#505764">A place for your people, shared interests and conversations.</p>
<p style="font-size:16px;line-height:1.6;color:#505764">Choose a username and password to join Heard.</p>
<table role="presentation" cellspacing="0" cellpadding="0" style="margin:28px 0"><tr><td style="background:#ded3c2;border-radius:28px"><a href="${url}" style="display:inline-block;padding:16px 32px;color:#4a3521;font-size:16px;font-weight:bold;text-decoration:none;border-radius:28px">Join Heard</a></td></tr></table>
<p style="font-size:14px;line-height:1.6;color:#667080">This invitation is for one account and expires in seven days. If you weren’t expecting it, you can ignore this email.</p>
<p style="font-size:12px;line-height:1.6;color:#667080;overflow-wrap:anywhere;word-break:break-all">Button not working? Open this link:<br><a href="${url}" style="color:#4a3521">${url}</a></p>
<hr style="border:0;border-top:1px solid #e4dfd6;margin:28px 0 20px">
<p style="font-size:13px;line-height:1.6;color:#667080;margin:0">Heard · <a href="${home}" style="color:#4a3521">${escape(link.host)}</a><br>Need a hand? <a href="mailto:${contact}" style="color:#4a3521">${contact}</a></p>
</td></tr></table></td></tr></table></body></html>`,
  }
}
