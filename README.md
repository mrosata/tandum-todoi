# Tandem

A shared to-do list for two (or a few) people. It's an installable web app (PWA) on AWS Amplify Gen 2.

**AI runs only when you press a ✨ button.** Everything else is plain code and costs nothing to run.

| Feature | How it works | Uses AI? |
|---|---|---|
| Quick add | `call plumber tmrw p1 30m` → due date, priority, duration | No (local parser) |
| Voice capture | 🎙 uses the browser's built-in speech recognition | No |
| ✨ Turn into tasks | Turns messy text or dictation into separate, dated tasks you can review | Yes (Nova Micro) |
| ✨ Break down | Splits a task into checkable subtasks you can review | Yes (Nova Micro) |
| Urgency sort | Scores tasks by priority, due date and age | No |
| ✨ Prioritize | Model ranks open tasks and gives a one-line reason for each | Yes (Nova Micro) |
| Auto-schedule | Reads your Google Calendar, fits tasks into free time, writes events back | No (greedy scheduler) |
| ✨ Ask | Questions about the shared list ("what's overdue?") | Yes (Nova Lite) |
| Sharing | Invite code adds a person to a Space; changes sync live | No |

## Architecture

- **Frontend:** React + TypeScript + Vite, `vite-plugin-pwa` (manifest + service worker).
- **Auth:** Cognito email/password (`amplify/auth`).
- **Data:** AppSync + DynamoDB (`amplify/data`). `Space`, `Task`, `Comment` and `Moment` models use multi-owner auth (`ownersDefinedIn('members')`). Every task, comment and moment carries its space's member list.
- **`joinSpace` Lambda:** Looks up an invite code, adds the caller to the space, and copies the new member list onto existing tasks, comments and moments.
- **Soft deletes (`trash` Lambda):** Members can't delete `Task`, `Comment` or `Moment` rows. The app calls the `softDelete` mutation, which stamps `deletedAt`/`deletedBy` on the task, its subtasks and its comments, or on the single comment or moment. Members can read those fields (the app hides stamped rows) but can't write them, so only an admin can undo a delete, through the `restore` mutation.
- **Admins:** Members of the `admins` Cognito group. The `admin-claims` pre-token-generation trigger adds verified emails listed in the `ADMIN_EMAILS` secret to that group at sign-in. Models allow `allow.group('admins')` full access, and `/admin` is the admin console: every family, task, comment and moment, including deleted ones, with restore and permanent delete.
- **`ai` Lambda:** The only code that calls a model. It uses Bedrock `Converse` with `us.amazon.nova-micro-v1:0` (parse/breakdown/prioritize) and `us.amazon.nova-lite-v1:0` (ask). Inputs are capped at 12k characters and outputs at ≤2k tokens. Token usage is logged to CloudWatch. To change models, edit `amplify/functions/ai/resource.ts`.
- **Claude connector (`connector` Lambda):** A small MCP server on a Lambda function URL with three tools: `list_tasks`, `add_task`, `complete_task`. It calls AppSync with the signed-in person's own token, so the usual access rules apply. It also serves the OAuth metadata and client registration that Cognito lacks, and passes sign-in through to Cognito using a separate app client that can only return to Claude. The address is written to `amplify_outputs.json` and shown in Settings. Plans for phone widgets are in [`docs/widgets.md`](docs/widgets.md).
- **Google Calendar:** Called straight from the browser with Google Identity Services, so no secrets are stored server-side. Tokens last about 1 hour and are kept in `sessionStorage`.

## Deploy (Amplify console)

1. **Region and models.** Use **us-east-1, us-east-2 or us-west-2**. Check that Amazon Nova Micro and Nova Lite are available under Bedrock → Model access. Request access if needed.
2. **Create the app.** Go to Amplify console → *Create new app* → GitHub → this repo → branch `main`. Amplify picks up `amplify.yml`, deploys the backend with `ampx pipeline-deploy`, and builds the site. Keep the default service role it creates.
3. **First deploy** gives you a URL like `https://main.<appId>.amplifyapp.com`. The app works now, but without Google Calendar.

## Google Calendar setup (for auto-scheduling)

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project and enable the **Google Calendar API**.
2. Set up the **OAuth consent screen**: External, publishing status *Testing*, scope `.../auth/calendar.events`. Add both of your Google accounts as **test users**.
3. Go to **Credentials** → *Create OAuth client ID* → *Web application*. Set **Authorized JavaScript origins** to:
   - `https://main.<appId>.amplifyapp.com`
   - `http://localhost:5173` (local dev)
4. Copy the client ID. In the Amplify console, open App settings → Environment variables, add `VITE_GOOGLE_CLIENT_ID`, then redeploy.

Each person connects their own calendar on the **Plan** tab. Planned task blocks go onto the calendar of whoever pressed *Apply*.

## Push notifications (comments)

When someone comments on a task, the other members' devices get a notification, even with the app closed.
A DynamoDB stream on the Comment table triggers the `notify` function, which sends Web Push via VAPID.

1. One-time: add the Amplify secret **`VAPID_PRIVATE_KEY`** (Hosting → Secrets → all branches). The matching
   public key is committed in `src/lib/push.ts` and `amplify/functions/notify/resource.ts`.
   To rotate: `npx web-push generate-vapid-keys`, put the new public key in both files and the private key in
   the secret. Everyone then turns notifications on again.
2. Each person: Settings → Notifications → Turn on. On iPhone/iPad this only works from the Home Screen app
   (iOS 16.4+).

## Admins

Admins can open **Settings → Admin console** (`/admin`) to see every family, task, comment and moment, including deleted ones, restore or permanently delete them, and move a task (with its subtasks and comments) to another family.

1. One-time: add the Amplify secret **`ADMIN_EMAILS`** (Hosting → Secrets → all branches), a comma-separated list such as
   `alice@example.com,bob@example.com`. It's a secret so the admins' addresses aren't published in this repo.
   For a sandbox: `npx ampx sandbox secret set ADMIN_EMAILS`.
2. At sign-in, a Cognito trigger adds those people to the `admins` group (and removes anyone taken off the list).
   The access token picks the group up at the *next* sign-in or token refresh (within an hour), so sign out and
   in twice to see the Admin console straight away. Only a **verified** email counts.

## Environments

Each environment is a **git branch** connected in Amplify Hosting (`main` is production). Its settings live in
[`config/environments.ts`](config/environments.ts), so as little as possible is configured by hand:

| What | Where it comes from |
| --- | --- |
| Backend (data, auth, functions) | Deployed per branch by `amplify.yml` (`ampx pipeline-deploy`) |
| Sign-in callback/logout URLs | Derived from the branch, app ID and `domain` in the config |
| Custom domain + certificate + DNS | Created on deploy when `domain` and `manageDomain` are set (Route 53 zone in this account) |
| Forwarding amplifyapp.com → custom domain | `redirectToDomain`; only once the domain responds |
| Google Calendar client ID | `GOOGLE_CLIENT_ID` in the config (public) |
| Secrets (Google client secret, VAPID key, admin emails) | Amplify Secrets set for **All branches**, so new branches inherit them |

**Add a test environment**

1. Add an entry to `ENVIRONMENTS` (optional; without one it uses the default amplifyapp.com address), commit,
   and push a branch with that name.
2. Amplify → **Add branch** → pick it. (Or turn on branch auto-detection for a pattern such as `env/*` once.)
3. Google sign-in only: in the Google OAuth client, add the new environment's Cognito domain
   `https://<cognito-domain>/oauth2/idpresponse` as a redirect URI, and its site address as a JavaScript origin.
   Google doesn't allow wildcards, so this is the one per-environment step outside the repo.

Deleting the branch in Amplify removes its backend and custom domain.

## Guide and changelog

User docs are Markdown files in `src/docs/`, shown at `/docs` (public, no sign-in). New features get a guide
update plus a dated line in `src/docs/changelog.md`; see `CLAUDE.md`.

## Sharing

1. Both people sign up.
2. Person A: **Settings → Create invite code**.
3. Person B: **Settings → enter code → Join**. B now sees A's "Home" space, and edits from either person sync live.

## Install on a phone or desktop

- **Chrome/Edge:** the install icon in the address bar, or menu → *Install Tandem*.
- **iPhone:** Safari → Share → *Add to Home Screen*.

## Local development

```bash
npm install
npx ampx sandbox        # needs local AWS credentials; writes amplify_outputs.json
npm run dev
npm test                # scheduler, quick-add parser, prompt builder
```

## Cost notes

- With no ✨ presses, the app makes no model calls. Two users should stay within or near the AWS free tiers for Cognito, AppSync, DynamoDB and Lambda.
- One ✨ press on Nova Micro uses about 1–2k tokens, which is a tiny fraction of a cent. Per-call token usage is in the `ai` function's CloudWatch logs.

## Known limits

- Voice capture needs Chrome, Edge or Safari. Firefox doesn't support the Web Speech API, and the iOS home-screen app can be unreliable with it.
- The Google connection lasts for the browser session (about 1 hour). The app asks you to connect again when it expires.
- Scheduling preferences (work hours, days) are stored per device.
