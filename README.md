<p align="center"><img src="build/icon.png" width="110" alt="Lavender logo"></p>

# Lavender

A clean, dark lavender notes app for Windows and Android. Your phone and laptop sync with each other over your own Wi-Fi. There's no cloud and no account, and the laptop keeps the backups.

- **Rich notes:** headings, bullet and numbered lists, bold, italic, underline, strikethrough, highlight, quotes, code blocks, dividers, links. Markdown shortcuts work as you type (`# `, `- `, `[] `).
- **Checklists** with nested items and a progress bar on each note
- **Reminders** once, daily, weekly or monthly. They go off on both the phone and the laptop, even with the app closed.
- **Passcode lock:** locked notes are encrypted (AES-256) and ask for the passcode every time you open them
- **Trash** with undo and restore; deleted notes stay for 30 days
- **Sort** by last edited, date created or title; **pin** notes to the top; **search** and **filters** (pinned, checklists, reminders)
- **Wi-Fi sync:** the laptop is the hub. The phone finds it on the network and syncs when you open the app and every few minutes while it's open.
- **Backups:** the laptop keeps `notes.json` plus a dated copy for each of the last 60 days

## Install

Download both files from the [latest release](https://github.com/EzanNebiu/Lavender-Notes/releases/latest).

**Windows:** run `Lavender-Setup-*.exe`. It installs for your user, adds a desktop shortcut and starts with Windows in the tray (so reminders and sync keep working). If Windows Firewall asks, allow Lavender on **private** networks so the phone can reach it.

**Android:** open `Lavender-*.apk` on the phone and allow installs from that source. On Samsung, turn off **Auto Blocker** first (Settings → Security and privacy). On first start, allow notifications so reminders can reach you; Settings has a **Send test** button to check.

### Pair the phone

1. On the laptop, open **Settings**. It shows the laptop's address and a 6-digit pair code.
2. On the phone, open **Settings** → tap **Find** (or type the address) → enter the code → **Pair & sync**.

Both devices must be on the same Wi-Fi. Changes made while apart sync the next time they meet; if both changed the same note, the newer edit wins.

## Where your notes are

| Device | Location |
|---|---|
| Windows | `Documents\Lavender\notes.json`, daily copies in `Documents\Lavender\backups\` |
| Android | App storage (removed if you uninstall the app; the laptop keeps the synced copy) |

Locked notes are stored encrypted on both devices and in the backups. There is no way to recover a forgotten passcode.

## Build it yourself

Requirements: Node 22+ (the Capacitor CLI itself needs Node 24), JDK 21, Android SDK (platform 37).

```bash
npm install

# Windows: dev, then installer (written to release/)
npm run dev:desktop
npm run dist:win

# Android
npx vite build
npx -y -p node@24 node node_modules/@capacitor/cli/bin/capacitor sync android
cd android && ./gradlew assembleRelease
```

The APK is written to `android/app/build/outputs/apk/release/`. Release signing reads `android/keystore.properties` (not in the repo); without it, the build is unsigned. Android only installs an update over an existing install if it is signed with the same key.

## How it works

| Piece | Where |
|---|---|
| Interface (React + TipTap editor) | `src/` |
| Notes store, merge rules, reminder maths | `src/lib/store.ts`, `src/lib/notes.ts` |
| Passcode lock and encryption | `src/lib/lock.ts`, `src/components/Lock.tsx` |
| Android storage, reminders, sync client | `src/lib/android.ts` |
| Desktop: window, tray, backups, sync server, reminders | `electron/main.cjs` |

The desktop app runs a small HTTP server on port 47321. The phone sends its notes with the pair code, the laptop merges them (newest edit of each note wins, deletes travel as tombstones), saves, and sends the merged list back.
