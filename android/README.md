# Tandem Widget for Android

A home screen widget for Tandem: see your family's to-dos, add one, check one off. Everything else stays in
the web app. Needs Android 12 or later.

- **Sign-in** opens in the browser (Cognito, email or Google) and returns to the app. The sign-in is encrypted
  with a key held in the phone's key store, and lasts 180 days.
- **Changes** show at once, are saved on the phone, and are sent when there's a connection (`Actions`, `Api.sync`).
- **Refresh** runs about every 30 minutes, after each change, and from the refresh button.
- **Settings** (sign-in client, API address) come from `https://<site>/app-config.json`, which the web build
  writes from the backend's outputs. The site address is in `app/build.gradle.kts`.

## Build

GitHub builds it on every change here (`.github/workflows/android.yml` runs `ci.sh`), tests it on an emulated phone, and keeps
the APK and pictures of the widget with the run. To build it yourself, open this folder in Android Studio.

The APK from each run is a **test build** signed with a throwaway key, so a newer one won't install over it: remove
the old one first. For builds that update in place, sign them with one key that you keep. Never commit that key: this repo is
public. `app/build.gradle.kts` reads it from `ANDROID_KEYSTORE_FILE` and `ANDROID_KEYSTORE_PASSWORD` (alias `tandem`).
