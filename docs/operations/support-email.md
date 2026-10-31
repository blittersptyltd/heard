# Support email: support@heardme.app → admin@blitters.com (operator runbook)

Mail to **support@heardme.app** is received by Resend and forwarded to **admin@blitters.com** by
the heard web app (BLI-1753). Resend has no built-in forward rule, so a webhook does the forwarding.

## How it works

1. **DNS (already in place, no change needed).** The root MX for `heardme.app` is Resend
   receiving: `heardme.app MX 5 inbound-smtp.ap-northeast-1.amazonaws.com`, at nameserver.net.au.
   Sending uses `send.heardme.app` (SPF and the bounce MX) and the `resend._domainkey` DKIM record.
   Don't add other root MX records, or mail stops reaching Resend.
2. Resend receives the mail and sends an `email.received` webhook to
   `https://heardme.app/api/email/inbound`. The webhook carries metadata only, never the body.
3. The route checks the Svix signature with `RESEND_INBOUND_WEBHOOK_SECRET`. It uses the raw body
   and rejects anything older than 5 minutes.
4. If `support@heardme.app` is in `to`, `cc`, `bcc` or `received_for`, the route uses
   `RESEND_INBOUND_API_KEY` to:
   - fetch the email (`GET /emails/receiving/{id}`) and its raw message;
   - send one email (`POST /emails`) with:
     - **From:** `heard support <support@heardme.app>`
     - **To:** `admin@blitters.com`
     - **Reply-To:** the original sender
     - **Subject:** `[heard support] <original subject>`
     - **Body:** a short header block plus the original plain text
     - **Attachment:** the untouched original as `original-message.eml`, with its own
       attachments, up to 25 MB.
5. `Idempotency-Key: support-forward/<email_id>` means a Resend retry of the same email doesn't
   send it twice (Resend keeps the key for 24 hours).
6. Other events, and mail to any other heardme.app address, get a 200 and are ignored. Mail from
   `support@heardme.app` or `admin@blitters.com` is never forwarded, which prevents loops.
7. Responses:
   - Missing env vars: **503**.
   - A failed fetch or send: **502**, so Resend retries with backoff.
   - A bad signature: **401**.
   - Logs only name the failing step and status, never keys, addresses or content.

## One-time setup (Resend dashboard and Vercel)

1. **API key.** In Resend → **API Keys** → **Create API key**:
   - Name: `heard support forwarding`
   - Permission: **Full access**. Reading received mail needs it; "Sending access" can't call the
     receiving API.
   - Copy the key once. It starts with `re_`.
2. **Webhook.** In Resend → **Webhooks** → **Add webhook**:
   - Endpoint URL: `https://heardme.app/api/email/inbound`
   - Events: **email.received** only
   - Save, open the webhook and copy its **Signing secret** (it starts with `whsec_`).
3. **Receiving.** In Resend → **Domains** → `heardme.app`, check that **Receiving** is enabled and
   its MX record shows **Verified**.
4. **Vercel production env.** From `apps/web`, linked to the `heard` project in team
   `blitters-540bbe21`, run each command and paste the value when prompted. Don't put the values in
   shell history or chat.

   ```sh
   vercel env add RESEND_INBOUND_WEBHOOK_SECRET production --scope blitters-540bbe21
   vercel env add RESEND_INBOUND_API_KEY production --scope blitters-540bbe21
   ```

   Or use Vercel → heard → Settings → Environment Variables, with **Production** only and
   **Sensitive** on.

5. **Redeploy production** so the function picks up the new variables. The next push to `main`
   does it, or run `vercel redeploy <production-url> --scope blitters-540bbe21`.

Until both variables are set, the route answers 503 and Resend keeps retrying. Mail is not lost:
it stays in Resend → Emails → **Receiving**.

## Test

1. Send a short email to `support@heardme.app` from any outside address.
2. In Resend → Emails → Receiving, the email appears. The webhook's **Deliveries** tab should show
   `200` with `{"forwarded":true,...}`.
3. admin@blitters.com gets `[heard support] <subject>` from `heard support`, with the original
   attached. Pressing Reply in Gmail answers the original sender.

If a delivery shows `401`, the signing secret is wrong. `503` means an env var is missing or the
deploy predates it. `502` means the API key lacks Full access, or Resend failed; check the
function log for the failing step. Fix it, then **Replay** the delivery from the webhook page. The
idempotency key prevents a duplicate when the first attempt actually sent.

## Limits

- **Replying as support@.** Replies from Gmail come from admin@blitters.com, not support@. To
  answer as support@, add `support@heardme.app` as a Gmail "Send mail as" address using Resend
  SMTP (`smtp.resend.com`, port 465, user `resend`, password: a sending-access API key). Gmail
  sends a verification code to support@, which this forwarding delivers.
- **Spam filtering.** The forward is a new email from heardme.app (it passes SPF and DKIM through
  Resend), so Gmail doesn't filter it as the original sender. Check the original's SPF, DKIM and
  DMARC results in Resend → Receiving if a message looks suspicious.
- **Size.** Originals over 25 MB are not attached. The forward says so; open the original in
  Resend.
- **Other addresses.** Only support@ is forwarded. Other addresses at heardme.app are received by
  Resend and ignored here.
