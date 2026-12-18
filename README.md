# Taskmate

A personal AI planner. Chat to add, edit and plan tasks; see them on the Today,
Tasks and Calendar pages; edit anything by hand. Every change the AI wants to make
shows up as a card with **Approve / Reject** and nothing is saved until you approve.

- **Next.js 16** (App Router, TypeScript) — frontend and backend in one app
- **Supabase** — Postgres database + email login, with row-level security
- **AI** — Claude and Gemini through one provider-neutral layer (`src/lib/ai`)
- **UI** — Tailwind CSS, Radix primitives, light/dark themes, installable on your phone

## 1. Set up Supabase (once)

1. In your Supabase project, open **SQL Editor → New query**, paste all of
   [`supabase/schema.sql`](supabase/schema.sql) and click **Run**.
2. Open **Authentication → URL Configuration** and set **Site URL** to
   `http://localhost:3000` (change it to your real URL when you host).
3. Open **Project Settings → API** and copy the **Project URL** and the **anon public** key.

## 2. Add your keys

Fill in `.env.local` in this folder (it already exists; never commit it):

```
NEXT_PUBLIC_SUPABASE_URL=...        # Project URL
NEXT_PUBLIC_SUPABASE_ANON_KEY=...   # anon public key
ANTHROPIC_API_KEY=...               # console.anthropic.com
GEMINI_API_KEY=...                  # aistudio.google.com/apikey
```

AI keys stay on the server; the browser never sees them. A model whose key is
missing shows as unavailable in the model picker.

## 3. Run it

```bash
npm install
npm run dev
```

Open http://localhost:3000, click **Create an account**, and sign in.

After you've made your account, turn off new sign-ups so nobody else can register:
Supabase → **Authentication → Sign In / Providers → Email** → disable
**Allow new users to sign up**.

### On your phone (same Wi-Fi)

Run `npm run dev -- -H 0.0.0.0`, then open `http://<your-mac's-ip>:3000` on your phone.
Use **Share → Add to Home Screen** to install it like an app.

## Hosting

It's a standard Next.js app, so it runs on any Node host (Vercel, Netlify, Railway,
Render, Fly, a VPS with `npm run build && npm start`). Set the same environment
variables there, and add your hosted URL to Supabase's **Site URL / Redirect URLs**.

## Notifications (reminders + morning summary)

1. Run `supabase/migrations/004_notifications.sql` in the Supabase SQL editor.
2. Set these environment variables (see `.env.example`): `NEXT_PUBLIC_VAPID_PUBLIC_KEY`,
   `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`.
   The service role key is used only by `/api/cron/notify`; never give it a `NEXT_PUBLIC_` prefix.
3. After deploying, turn on the `pg_cron` and `pg_net` extensions in Supabase and run
   `supabase/notifications-schedule.sql` with your app's address and `CRON_SECRET`.
4. In the app: **Settings → Notifications → Turn on**, on each device.
   On iPhone, add Taskmate to the Home Screen first and turn it on from there.

## Plan boards (whiteboard)

Run `supabase/migrations/005_boards.sql` once in the Supabase SQL editor. Then **Plan** in the
sidebar holds your boards: sticky notes, boxes, diamonds, circles, text, frames, arrows with
labels, and task cards that show your real tasks. Boards save automatically; a device that
falls behind never overwrites newer changes (you choose "Load latest" or "Keep mine").

Shortcuts: `S` sticky · `R` box · `U` rounded box · `D` diamond · `O` circle · `T` text ·
`F` frame · `K` task card · double-click empty space for a sticky · `Enter` edit ·
`⌘Z` / `⇧⌘Z` undo / redo · `⇧T` tidy up · `⌘D` duplicate · `⌘C` / `⌘V` copy / paste (pasting a list makes one
sticky per line) · `Delete` remove · Space-drag or two-finger scroll to pan, pinch to zoom.

The assistant can read your boards too. **Ask AI** (top of a board) opens a chat with the board
attached, and **Turn into tasks** (shown when items are selected) asks it to make tasks from the
selected notes, following the arrows for order. As always, every task comes as an Approve / Reject
card first. You can also just ask in any chat, e.g. "what's left on my Launch board?".

It can draw too: "draw my signup flow on this board", "brainstorm launch ideas on a new board".
It only decides *what* goes on the board; Taskmate lays it out neatly in a new frame beside your
existing items (it never moves or edits them). You see a preview on the approval card first.
For **Undo** on drawings, also run `supabase/migrations/006_board_activity.sql` once.

**Tidy up** (`⇧T`, or the wand in the selection bar) straightens a messy selection; select a frame
to tidy everything inside it.

## How the AI works

```
src/lib/ai/
  types.ts            provider-neutral messages, tools, ProviderAdapter interface
  models.ts           models shown in the picker  ← add a model here
  registry.ts         provider list               ← register a new provider here
  providers/
    anthropic.ts      Claude (official Anthropic SDK)
    gemini.ts         Gemini (official Google Gen AI SDK)
  tools.ts            what the AI can do: list/create/update/complete/delete tasks, create categories
  agent.ts            the loop: model → tools → waits for your approval → continues
```

**Adding a provider** (e.g. OpenAI): write `providers/openai.ts` implementing
`ProviderAdapter` (convert history to its format, call the API, return text + tool calls),
add it to `registry.ts`, and add its models to `models.ts`. Nothing else changes.

**Approvals:** read-only lookups run immediately. Changes are saved as `pending` rows
in the `actions` table and shown as cards. `/api/chat/decide` runs the approved ones,
tells the AI what happened, and the conversation continues. Sending a new message
while cards are pending declines them. Every change (by you or the AI) is logged in
`activity_log`, which powers **Undo**. You can turn approvals off in Settings.
# taskmate
