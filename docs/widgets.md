# Phone widgets: plan

The goal is on-the-go basics only: see to-dos, add one, check one off. Everything else stays in the app.

A web app can't put a widget on an Android or iPhone home screen, so a widget needs a native host. There are two.

## Route 1: Claude widgets

The Claude app runs the widget. It needs the [connector](../amplify/functions/connector) and a paid Claude plan (Pro, Max or Ultra) for each person.

| | Android | iPhone |
| --- | --- | --- |
| List and check off | `list_tasks`, `complete_task` | the same |
| Add | typed in the widget: `add_task` with `shorthand: true` | a link to `/?add=1`, as iPhone widgets have no text entry |
| Needs | Android 12 | iOS 26.4 |

1. Deploy the connector and connect it in Claude. **Prove sign-in works before going further.**
2. Build the Android widget from a Claude chat with the connector on, then the iPhone one.

## Route 2: Tandem's own apps

Small Android and iPhone apps whose main job is the widget, with the web app doing the rest. No Claude plan needed, and refreshes are up to Tandem.

| | Android | iPhone |
| --- | --- | --- |
| App | Trusted Web Activity showing the web app | a small native app |
| Widget | Jetpack Glance | WidgetKit with App Intents (check off without opening the app) |
| Add | a small native screen opened from the widget | the same |
| Build | Android Studio or CI | a Mac with Xcode, or CI with macOS |
| To install | a signed APK, or Google Play | an Apple Developer account, then TestFlight or the App Store |

What both apps need from this repo, none of it built yet:

- **Sign-in:** another Cognito app client (public, PKCE, no secret) with a return address each app owns, opened in the system browser. Tokens go in the Keystore or Keychain, shared with the widget.
- **Data:** AppSync directly, with the person's token. The queries in `amplify/functions/connector/tools.ts` are the ones a widget needs. When changing a task, ask for every field back (`ROW_ALL`), or open copies of the web app lose what's left out.
- **Refresh:** on a timer, after each tap, and later by push. The `notify` function is where push would be added.

### Decide before starting

1. Which phones need it. If everyone at home uses Android, skip the iPhone app.
2. Whether there's an Apple Developer account and a Mac.
3. Private installs or public store listings. Stores add review, privacy forms and screenshots.

## Known gap on iPhone

`/?add=1` opens in Safari, not in the Home Screen copy of Tandem, and the two keep separate sign-ins. The first time, people sign in to Tandem in Safari too.
