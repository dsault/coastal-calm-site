# Guest chat setup

This Worker adds a guest assistant for D&D Coastal Calm Resort. The same resort guide answers on the website and on Meta Messenger (Facebook Page messages, and Instagram DMs when the Page is linked).

Static pages, CSS, images, and the existing site routes are unchanged. `wrangler.jsonc` sends only `/api/*` to the Worker (`run_worker_first`). Every other request is still served from the asset directory.

## Routes

- `POST /api/chat` for the website widget. Body: `{ "messages": [{ "role": "user", "content": "..." }], "sessionId": "optional" }`.
- `GET /api/messenger/webhook` for the Meta verify handshake.
- `POST /api/messenger/webhook` for inbound Facebook Page and Instagram messages.

The assistant calls the xAI Chat Completions API at `https://api.x.ai/v1/chat/completions`. Temperature is `0.2`. The model defaults to `grok-4.20-0309-non-reasoning` and can be changed with `XAI_MODEL`.

## 1. Secrets

Do not put keys in git, in `wrangler.jsonc`, or in the widget. Create them as Worker secrets:

```bash
npx wrangler secret put XAI_API_KEY
npx wrangler secret put META_VERIFY_TOKEN
npx wrangler secret put META_PAGE_ACCESS_TOKEN
npx wrangler secret put META_APP_SECRET
```

| Secret | What it is |
| --- | --- |
| `XAI_API_KEY` | API key from the xAI console. Sent only as a bearer token to `api.x.ai`. |
| `META_VERIFY_TOKEN` | A random string you invent (at least 12 characters). The same string is pasted into the Meta webhook form. `openssl rand -hex 32` is a good source. |
| `META_PAGE_ACCESS_TOKEN` | Page access token for the D&D Coastal Calm Resort Facebook Page. Used to send replies. Instagram replies use this same token when the Instagram account is linked to that Page. |
| `META_APP_SECRET` | App Secret from the Meta app, under App settings, Basic. Used only to check `X-Hub-Signature-256`. |

For local development, copy the example file and fill it in. `.dev.vars` is gitignored:

```bash
cp .dev.vars.example .dev.vars
npx wrangler dev
```

`XAI_MODEL` is optional. It is already set to `grok-4.20-0309-non-reasoning` under `vars` in `wrangler.jsonc`. To use another model, change that value and deploy again. Use a model name made of letters, numbers, dots, underscores, colons, or hyphens, up to 64 characters. An unsafe value falls back to `grok-4.20-0309-non-reasoning`.

You can set secrets before or after the first deploy. The website widget keeps working as a static button either way. Until `XAI_API_KEY` is set, normal questions get a fallback with the resort phone, email, and Messenger link. Ferry times, pool hours, payment methods, karaoke and billiards fees, complaints, refund requests, and event quotes still get a scripted front desk reply, because those answers must not be guessed.

## 2. Deploy

Use Wrangler 4 (or any Wrangler that accepts `run_worker_first` as a list of routes).

```bash
npx wrangler deploy
```

Confirm a normal page still loads, for example `https://coastal-calm.com/rooms.html`, and that `/api/chat` is no longer a missing asset.

## 3. Test the website chat

From a machine that can reach the deployment:

```bash
curl -sS -X POST https://coastal-calm.com/api/chat \
  -H "Origin: https://coastal-calm.com" \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"What is the January special for a Standard room?"}]}'
```

Local wrangler:

```bash
curl -sS -X POST http://127.0.0.1:8787/api/chat \
  -H "Origin: http://127.0.0.1:8787" \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"How do I book?"}]}'
```

Browser calls are allowed only from `https://coastal-calm.com`, `https://www.coastal-calm.com`, and `http://localhost` or `http://127.0.0.1` on any port. Other origins get `403` and no answer. `curl` with no `Origin` header is allowed so you can test from a terminal.

Limits, per IP (`CF-Connecting-IP`):

- 20 requests per minute (`429` and `Retry-After: 60`).
- Up to 16 messages.
- Each message up to 2000 characters.
- 8000 characters across the conversation.
- Roles from the browser can only be `user` or `assistant`. A `system` role is rejected so a guest cannot replace the resort prompt.

A success body looks like `{ "reply": "...", "handoff": false, "sessionId": "..." }`. `handoff` is `true` when the guest needs a person (see below).

Run the unit tests before you deploy:

```bash
npm test
```

## 4. Connect Facebook Page Messenger

1. Open [Meta for Developers](https://developers.facebook.com/) and create an app (Business type is the usual choice). Add the Messenger product.
2. In Messenger settings, connect the Facebook Page for D&D Coastal Calm Resort.
3. Generate a Page access token. The token needs permission to read and reply to Page messages (`pages_messaging` and `pages_manage_metadata` are the usual pair). Store it as `META_PAGE_ACCESS_TOKEN`.
4. Copy the App Secret into `META_APP_SECRET`.
5. Choose the verify token, store it as `META_VERIFY_TOKEN`, and deploy so the secret is live before you click Verify.
6. In the Messenger webhook form, set:
   - Callback URL: `https://coastal-calm.com/api/messenger/webhook`
   - Verify token: the same string as `META_VERIFY_TOKEN`
7. Subscribe the Page to the `messages` field. Delivery and read fields are optional. The Worker ignores `message.is_echo`, `delivery`, and `read`, so it will not reply to itself or to receipts.
8. In the Meta app, send a test message from a Facebook account that is allowed to message the Page (add yourself as a tester while the app is in development). A text message should get a reply. An echo of the Page's own message should not.

Check the handshake by itself:

```bash
curl -sS "https://coastal-calm.com/api/messenger/webhook?hub.mode=subscribe&hub.verify_token=YOUR_TOKEN&hub.challenge=12345"
```

A match returns `12345` as plain text. A mismatch returns `403`. A missing secret returns `503`.

Meta signs every POST with `X-Hub-Signature-256` (HMAC-SHA256 of the raw body, hex, prefixed with `sha256=`). The Worker compares that header to the App Secret in constant time. A bad signature returns `403` and no guest reply. Do not pretty-print or rewrite the body before the check. The Worker reads the raw request bytes.

The Worker answers Meta with `200` and the text `EVENT_RECEIVED`, then sends the guest reply in the background. Replies go to `https://graph.facebook.com/v21.0/me/messages` with the Page access token in the `Authorization` header, not in the query string. Facebook messages include `messaging_type: RESPONSE`. Text longer than 2000 characters is split on a blank line, a line break, a sentence, or a space, and each piece is sent in order.

## 5. Connect Instagram DMs

1. In the same Meta app, add the Instagram product.
2. Link the resort Instagram professional account to the same Facebook Page.
3. Subscribe the Instagram account to `messages` and point it at the same callback URL and verify token. Instagram sends `"object": "instagram"`. Facebook sends `"object": "page"`. Both are handled.
4. The reply uses the same Page access token and the same Graph `/me/messages` call. Instagram payloads do not include `messaging_type`, because that field is for Facebook Messenger.
5. Send yourself an Instagram DM while the app is in development and you are a tester. Echoes and read receipts are ignored on this channel too.

If Instagram replies fail with a token error, regenerate the Page token after the Instagram account is linked, and confirm `instagram_manage_messages` is granted.

## 6. Website widget

`assets/chat-widget.js` and `assets/chat-widget.css` are included from each public HTML page. The button says "Chat with us" and uses the site coastal palette (ocean blue `#2a7da8` on the light background). The panel has starter chips (Rooms & Rates, January Special, How to Book, Getting Here), a Book Now link to `https://letsbook.me/booking/ddcoastalcalmresort`, and it stores the conversation in `sessionStorage` under `ddcc-guest-chat-v1`.

If `/api/chat` is unreachable, or the response has no reply, the panel shows the phone `+63 956 172 9081`, `info@coastal-calm.com`, and the Messenger link `https://m.me/61582908533946`. Change `MESSENGER_URL` at the top of `assets/chat-widget.js` if the Page later has a username (`https://m.me/YourPageUsername`). The known Facebook profile remains `https://www.facebook.com/profile.php?id=61582908533946`.

## 7. What the assistant will say

Facts live in `src/knowledge.ts`. Website chat and Messenger both use `createGuestReply` in `src/reply.ts`, so the channels stay aligned. Answers are in English or Cebuano, matching the guest. Room questions point at the direct booking link.

Stay totals come from `src/pricing.ts`, not from model arithmetic. All children aged 5 and under sharing the existing bed stay free and do not count toward the room's maximum. Standard and Standard with Balcony rooms hold a maximum of 2 adults plus 1 child aged 6 to 17. All Deluxe room types hold a maximum of 5 guests in total, not counting those free children. When a guest gives the number of adults and the children's ages, the bot returns an itemized Plan Ahead and Flexible total.

The guest is told that front desk staff will follow up, with `+63 956 172 9081` and `info@coastal-calm.com`, when they:

- ask for a human, staff, or the front desk
- make a complaint or ask for a refund (a general question about the cancellation policy still gets the policy)
- ask for a group, wedding, or event quote (venue sizes are stated, prices are not)
- ask about ferry schedules, pool or jacuzzi hours, accepted payment methods, karaoke or billiards fees, or early check-in and late check-out fees

Those replies are scripted in the Worker so the model cannot invent a time, a fee, or a refund. The website JSON sets `"handoff": true` on them.

## 8. Troubleshooting

- Widget shows the phone and Messenger link: `XAI_API_KEY` is missing, xAI returned an error, or the browser could not reach `/api/chat`. Check the Worker logs and the secret.
- Meta verify fails: the verify token in the form and `META_VERIFY_TOKEN` differ, or the secret was saved after you clicked Verify. Save the secret, deploy, then verify again.
- Meta shows a signature warning, or guests never get a reply while the dashboard shows `403`: `META_APP_SECRET` does not match this app.
- The bot replies to its own messages: the event should have been ignored. Confirm the payload includes `message.is_echo` or that the sender id is the Page id. New code drops both.
- A guest gets no Instagram reply: the Page token was issued before Instagram was linked, or the app is still in development and the sender is not a tester.
- CORS error in the browser: the page origin is not `https://coastal-calm.com`, `https://www.coastal-calm.com`, or local http. The widget calls `/api/chat` on the same host, so a normal visit to the resort site sends an allowed origin.

## 9. Chat history and the private viewer (Cloudflare D1, free plan)

Every website chat exchange, and every Messenger and Instagram exchange, is saved in the D1 database `coastal-calm-chats` (binding `DB`). It stores the conversation id, channel, timestamps, the guest message, the bot reply, the page path on the website, and for Messenger and Instagram the sender id and profile name. It never stores IP addresses. Saving never blocks a reply: if D1 is down the guest still gets an answer.

Set up once:

```
npx wrangler d1 create coastal-calm-chats      # already done, id is in wrangler.jsonc
npx wrangler d1 migrations apply coastal-calm-chats --remote
npx wrangler secret put ADMIN_PASSWORD         # at least 12 characters
```

Read the chats at `https://coastal-calm.com/admin/chats`. The browser asks for a password (any user name, the password is `ADMIN_PASSWORD`). The list is newest first with Manila dates, a date picker, and a channel filter. Tap a row to read the full conversation. Times are Asia/Manila. Until `ADMIN_PASSWORD` is set the page answers 503. Search engines are told not to index it.

D1 on the Workers Free plan allows 5 GB of storage, 5 million rows read per day and 100,000 rows written per day, which is far above what this chat uses. Nothing here needs a paid plan.

## 10. Emailing Messenger and Instagram files

When a guest sends a file or photo (not a sticker) on Messenger or Instagram, the Worker downloads it (up to 8 MB per file, 15 MB in total) and emails it with the sender name, channel and Manila time, using the `EMAIL` send binding. The guest still gets the neutral reply from the bot.

Recipients come from `ATTACHMENT_EMAIL_TO` (comma separated, tried in order, first success wins). The sender is `ATTACHMENT_EMAIL_FROM`.

Free plan rules (Cloudflare Email Service): on Workers Free a Worker can send only to verified destination addresses in the account. `info@coastal-calm.com` is a routing address, not a destination address, so the send may be refused with `E_RECIPIENT_PLAN_RESTRICTED`. That is why the real inbox that `info@` forwards to is listed second. It must be a verified destination address under Email Routing, Destination addresses. The sender domain must also be onboarded under Email Service, Email Sending (Cloudflare adds records on the `cf-bounce` subdomain only, the root MX records are not touched). Until both are done the email fails, the failure is logged in the Worker logs as `attachment email failed`, and the guest reply and the chat history still work.
