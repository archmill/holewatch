# HoleWatch privacy policy

> **Draft.** Fill in the three `[PLACEHOLDERS]`, read it once against the current app, then delete this note.

_Last updated: [DATE]_

HoleWatch is a free, open-source Android app that connects to Pi-hole and AdGuard Home servers that you run. It is published by [PUBLISHER NAME]. Questions about this policy: [CONTACT EMAIL].

HoleWatch is a third-party app. It isn't made, endorsed or supported by Pi-hole or AdGuard.

## The short version

HoleWatch doesn't collect your data. There are no accounts, no analytics, no advertising and no crash reporting. The app talks only to the servers you add, and what it saves stays on your phone.

## What the app stores on your phone

- **Server details you enter:** a name, the server address, a username (AdGuard Home only) and display settings such as the refresh interval.
- **Server passwords:** kept in storage protected by the Android Keystore.
- **A log of the changes you make from the app:** which server, when, and what changed, including the domain or rule. It lets you review and undo changes. It keeps at most 500 entries, none older than 90 days. Removing a server doesn't remove its past entries.
- **Your theme choice:** light or dark.
- **Temporary session data:** while you use a Pi-hole server, the app holds a sign-in session in memory only. When you switch to another server, or edit or remove one, the app asks that server to end the session.

Dashboard statistics, the query log and your list of rules are fetched from your server and shown on screen. The app doesn't save them.

The app is excluded from Android's cloud backup.

## Where the data goes

The app sends requests only to the server addresses you add, for example your Pi-hole or AdGuard Home on your home network or over a VPN. Nothing is sent to the developer or to any third party. Your DNS queries, domain names, device names and passwords never reach the publisher.

## Network security

The app allows plain `http://` connections so it can reach servers on a local network. Someone on the same network could read that traffic, including your password. Use `https://` or a VPN such as Tailscale or WireGuard if you don't fully trust the network.

## Permissions

The app uses network access, to reach your servers, including those on your local network. It doesn't ask for your location, contacts, camera, microphone, photos or files.

## Children

The app isn't directed at children and collects no personal information from anyone.

## Your control

Removing a server in the app deletes its details and password. Uninstalling the app deletes everything it stored.

## Changes

If this policy changes, the new version will be published at the same address with a new date. The app's source code is public, so you can check these statements yourself: https://github.com/archmill/holewatch

## Contact

[CONTACT EMAIL]
