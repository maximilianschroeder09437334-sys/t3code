# Mobile notifications

Get push alerts, Live Activities, and home-screen widgets on iOS and Android when agents finish, fail, or need your approval or input.

## Prerequisites

- Sign in to **T3 Connect** on both your phone and host machine, or on Android set up [push from your own server](#android-push-without-t3-connect). A direct or Tailscale connection alone does not deliver background push notifications.
- Enable **Publish agent activity** in **Settings → Sharing & access** on the host.
- Enable **Device Notifications** in **Settings → Notifications** on mobile (Android requires Android 7.0+ and Google Play services).

## Live updates and widgets

- **Live progress**: Enable **Live Activity Updates** (iOS), **Agent Live Updates** (Android 16+, check **Live Update Settings** if missing), or **Ongoing Agent Activity** (older Android). Finished results stay visible for up to 15 minutes.
- **Silent live updates (Android 8+)**: Keep **Ongoing agent activity** on and disable **Agent alerts** in Android system notification settings.
- **iOS widget**: Add the **Agent Activity** widget to your Home Screen or Lock Screen (refreshes when you open T3; marks unfinished work stale after 10 minutes).

## Notes

- Ordinary alerts are muted while the mobile app is in the foreground, though viewing a thread on another device does not silence your phone.
- Force-stopping T3 Code in Android system Settings pauses push delivery until you reopen the app.

## Android push without T3 Connect

A self-hosted server can push to your Android phone directly through Firebase Cloud Messaging. Build the app with your own Firebase project (set `T3CODE_ANDROID_GOOGLE_SERVICES_FILE` to its `google-services.json`), then save that project's service-account key JSON as `fcm-service-account.bin` in the `secrets` folder of the server's data directory. The app registers its device with every connected server on its own. Alerts for agent pings, questions, approvals and finished runs then arrive while the app is closed. Without the key file the device still registers, and alerts wait until you add it.
