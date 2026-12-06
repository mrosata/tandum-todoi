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
