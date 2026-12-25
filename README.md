<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg">
  <img src="assets/hero-light.svg" width="100%" alt="Prompt Chains for Hello World, week 8. The example chain has six steps: describe with Haiku, find angles with Haiku, draft ten with Sonnet, score with Opus, punch up with Sonnet, pick five with Opus. Each step can use earlier answers.">
</picture>

<br>

![Next.js 16](https://img.shields.io/badge/Next.js-16-788c5d?style=flat-square)
![Supabase](https://img.shields.io/badge/database-Supabase-788c5d?style=flat-square)
![Models: Claude + Gemini](https://img.shields.io/badge/models-Claude%20%2B%20Gemini-788c5d?style=flat-square)
![Superadmins only](https://img.shields.io/badge/access-superadmins%20only-d97757?style=flat-square)

</div>

_Last updated: 2026-12-26_

**Hello World Prompt Chains** is a prompt chain tool (week 8) for the
[Hello World](https://github.com/Justaboringname/hello-world) caption app and
its [admin panel](https://github.com/Justaboringname/hello-world-admin). It's
a separate Next.js app in its own repository and Vercel project, sharing the
main app's Supabase database and Google sign-in. Only users whose
`profiles.is_superadmin` is `true` get past the login page.

A **chain** is a list of steps. Each step sends a prompt (and, if ticked, the
photo) to a model; later steps can use earlier answers. The last step writes
the captions. The assignment's example is seeded as
**🧪 Describe, riff, caption**, expanded to six steps: describe the photo
(Haiku, the only step that sees it) → find five funny angles (Haiku) → draft
ten captions with the glossary and saved examples (Sonnet) → an editor scores
each draft for funny, specific and kind (Opus) → punch up the best six
(Sonnet) → pick the final five (Opus). On Claude it runs in about 30 s.

## Routes

| Route                  | What it does                                                                 |
| ---------------------- | ---------------------------------------------------------------------------- |
| `/`                    | **Read** every chain with its step and run counts. **Create** a chain (name, slug, description) |
| `/chains/[id]`         | **Update** or **delete** the chain. **Create, update, delete** its steps (model, temperature, photo or not, system and user prompts). **Reorder** steps: up/down, or move to any position |
| `/chains/[id]/run`     | **Generate media**: run the chain on a photo from the app or an uploaded one, and watch each step's answer come in |
| `/chains/[id]/media`   | **View the media a chain produced**: its runs (photo + captions), filterable by status. For the main app's four vibes, also the photos posted with that vibe |
| `/runs/[id]`           | One run: the captions (each can be saved as an example), and every step with the exact prompts it was sent, who answered, and how long it took. Continue an unfinished run, or delete it |
| `/runs`                | Every chain's latest runs                                                     |
| `/login`, `/auth/callback`, `/denied` | The only pages open without being a superadmin                 |

Every page has a **Light / System / Dark** switch. The choice is kept in a
cookie, so the server renders the right colors on the first paint, and System
follows the device through CSS (`prefers-color-scheme`).

## Placeholders

| Placeholder        | Filled in with                                                              |
| ------------------ | --------------------------------------------------------------------------- |
| `{previous}`       | The answer of the step right before                                          |
| `{step_1}`, …      | Any earlier step's answer                                                    |
| `{location_line}`, `{location}` | Where the photo was taken, as a sentence or just the place     |
| `{terms}`          | The glossary from the admin panel's Terms page: slang and campus words the model might not know |
| `{examples}`       | Captions saved as examples for this chain (or for every chain)               |

The editor warns as you type about placeholders that don't exist or can't work
in that position (`{previous}` in step 1, `{step_3}` in step 2).

**Examples close the loop.** On a run's page, **☆ Save as example** saves that
caption to `ai_generation_examples` for the chain, with step 1's description of
the photo. The next run's `{examples}` includes it. That's our PM's note from
the professor: pick the funny captions out of a batch and feed them back into
the prompt, and use terms as a dictionary of words the AI doesn't know.

## How a run works

`start_prompt_chain_run()` copies the chain's steps into
`prompt_chain_run_steps`, so editing the chain later doesn't change what an old
run says it sent. Then the browser asks the server to run one step at a time.
Each request reads the earlier answers from the database (never from the
browser), fills in the placeholders, calls the model, and saves the answer
before the next step starts. A long chain never hits the 60 s function limit,
and you can watch it work. If the tab closes halfway, the run's page offers to
continue it.

Claude models go to Anthropic and Gemini models to Google. When the chosen
model can't answer (no key, an error, a refusal, overload), Gemini
Flash-Lite answers instead, and the run says so ("Answered by …", with the
reason), so a fallback never passes for the chosen model.

Runs live in their own tables, apart from `generations`, so test output never
shows up in the main app's public feed. Uploaded test photos go in the
uploader's folder of the photos bucket under `chain-runs/`.

## Keeping everyone else out

Same four checks as the admin panel: `proxy.ts` on every request, then
`requireAdmin()` on every page and every Server Action, then RLS. Every policy
in [`supabase/week8.sql`](supabase/week8.sql) requires `is_superadmin()`, and
column grants keep ids, owners and timestamps out of reach; a trigger stamps
when runs finish. The app only ever uses the signed-in user's session, never
the service role key. The session cookie is HttpOnly and has its own name.

## Setup

### 1. Database

In the Supabase SQL Editor, after the admin panel's `admin.sql` and
`week7.sql`, run [`supabase/week8.sql`](supabase/week8.sql). It's safe to
re-run; its last result should show RLS on and a policy for each of the four
tables. It makes `(chain_id, step_order)` deferrable so a reorder can shift
every step in one statement, which is why `week7.sql`'s seed no longer uses
`on conflict` for steps.

### 2. Supabase Auth

Authentication → URL Configuration → Redirect URLs: add
`http://localhost:3002/auth/callback` and
`https://<production-domain>/auth/callback`. Commit-specific URLs need a
wildcard entry such as `https://*-<vercel-team-slug>.vercel.app/auth/callback`;
without a match, Supabase sends people to the Site URL (the main app) without
signing them in here.

### 3. Vercel

```
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon or publishable key>
ANTHROPIC_API_KEY=<same key as the main app>   # Claude steps
GEMINI_API_KEY=<same key as the main app>      # Gemini steps, and the fallback
NEXT_PUBLIC_MAIN_APP_URL=https://<main-app-domain>  # optional: "View in app" links
```

Settings → Deployment Protection → turn off Vercel Authentication, so the
login page opens in an incognito window.

## Development

```bash
npm install
npm run dev -- -p 3002
```

Put the same variables in `.env.local`.
