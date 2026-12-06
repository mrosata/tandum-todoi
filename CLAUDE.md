# Working on Tandem

## Keep the guide and changelog up to date

The in-app guide lives in `src/docs/` (one Markdown file per topic, listed in `src/docs/content.ts`)
and is served publicly at `/docs`.

When a change adds or changes something a user would want to know about:

1. Update the matching guide page (or add a new page and register it in `content.ts`).
   Describe what the user sees and does, not the implementation. Check it matches the code.
2. Add a line to `src/docs/changelog.md` under today's date as a `## Month D, YYYY` heading
   (newest date first). Several changes on the same day go under the same heading. No versions.
3. The changelog is for **new features and notable improvements only**. Don't add bug fixes,
   refactors, or features that already existed.

The first `##` heading in the changelog drives the "What's new" dot in the app, so new dated
entries automatically surface to users.

## Keep configuration in the repo

Tandem should be deployable to new environments (one per git branch) with as few console steps as possible.

- Per-environment settings (custom domain, forwarding, public IDs) go in `config/environments.ts`.
  Don't hard-code the Amplify app ID or a branch URL elsewhere.
- Infrastructure goes in `amplify/` (CDK), not console settings, wherever Amplify allows it.
- Only real secrets live outside the repo, as Amplify Secrets for **All branches**. Public values (client IDs,
  VAPID public key) belong in the repo.
- If something truly can't be automated, document the manual step in README → Environments.

## Styling

All colors are CSS variables ("tokens") defined at the top of `src/index.css`: light values in `:root`,
dark values in the `prefers-color-scheme: dark` block right after it. To restyle, change token values; to add a
themable color, add a token to both blocks. Components use tokens, not raw colors. Keep sticky bars solid
(`--chrome-*`), not translucent.
