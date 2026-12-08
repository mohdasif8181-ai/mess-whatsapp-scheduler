# Mess – WhatsApp / SMS Message Scheduler (Android app)

An Android app (v1.0) that stores contacts and scheduled messages on the phone. At the scheduled time it rings and opens WhatsApp or Messages with the text already typed. It cannot press Send for you.

The web UI was first generated with Grok, then wrapped for Android with Capacitor.

## Features
- Compose scheduled messages and see them in a queue, with an alarm screen and a dark mode
- Import contacts from a spreadsheet (via `read-excel-file`)
- Local notifications when a message is due, including after a reboot (exact alarms)
- Opens `wa.me` / `whatsapp://` / `sms:` / `smsto:` in the WhatsApp or Messages app instead of inside the WebView
- Data stays on the phone (`localStorage`)

## Project layout
- `app/src/`: web UI source (Vite + React + TypeScript)
- `app/www/`: built web assets
- `app/android/`: Capacitor Android project
- `app/android/app/src/main/java/in/asif/wascheduler/`: native code (`OpenExternalPlugin`)
- Package `in.asif.wascheduler`, minSdk 24, targetSdk 36

## Build
```bash
cd app && npm install && npm run build && npx cap sync android
cd android && ./gradlew assembleRelease
```
Release signing reads `keys/keystore.properties` (relative to the `app/` folder). That file and the keystore are **not** included.

## Permissions
Grant the notification permission (`POST_NOTIFICATIONS`) so due-message alarms can ring when the app is closed. If notifications are denied, keep Mess open so the in-app alarm can ring.

## Screenshots
See `screenshot.png`, `screenshot-compose.png`, `screenshot-queue.png`, `screenshot-alarm.png` and `screenshot-dark.png` (if present in this repository).
