<div align="center">

# HoleWatch

**A free, open-source mobile app for Pi-hole and AdGuard Home.**
Monitor your DNS ad blocker, pause blocking, browse the query log and manage allow and block rules, from your phone.

[![CI](https://github.com/archmill/holewatch/actions/workflows/ci.yml/badge.svg)](https://github.com/archmill/holewatch/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
![Platform: Android](https://img.shields.io/badge/platform-Android-blue)
![Works with Pi-hole v6 and AdGuard Home](https://img.shields.io/badge/works%20with-Pi--hole%20v6%20%7C%20AdGuard%20Home-orange)

</div>

**Fix what your ad blocker breaks.** HoleWatch is an **Android app for Pi-hole and AdGuard Home**, talking only to your own servers. It connects straight from your phone over your home network or Tailscale. There is no account, no cloud service and no extra server to run.

<div align="center">
<img src="docs/screenshots/overview.png" width="23%" alt="HoleWatch dashboard showing DNS filtering status, pause buttons, query totals, percent blocked and a traffic chart" />
<img src="docs/screenshots/queries.png" width="23%" alt="HoleWatch query log listing recent DNS queries with blocked, permitted and cached labels and a search box" />
<img src="docs/screenshots/rules.png" width="23%" alt="HoleWatch rules screen with a form to add block or allow rules, a rule match tester and the list of existing rules" />
<img src="docs/screenshots/top-lists.png" width="23%" alt="HoleWatch dashboard lists of top permitted domains and top network clients" />
</div>

<p align="center"><sub>Screenshots use made-up data from the built-in demo server.</sub></p>

## Features

- **Dashboard:** total and blocked queries, percent blocked, a 24-bucket traffic chart, and top blocked domains, permitted domains and clients. It refreshes automatically at an interval you choose.
- **Troubleshoot:** when an app or site isn't working, pick the device, make the problem happen, and see what your server blocked meanwhile, with new blocks first. It only reads the query log and changes nothing.
- **Pause and resume blocking:** pause DNS blocking for 5 or 15 minutes, disable it, or resume it, from the dashboard or the header.
- **Query log:** recent DNS queries with search and filters for blocked, allowed and cached. Tap any domain to block or allow it.
- **Allow and block rules:** add or remove rules as exact domains, domains with all their subdomains (AdGuard Home), or regular expressions. Includes input validation, regex presets and a rule tester that shows what a domain would match.
- **Change log with undo:** every rule change and pause made from the app is listed on the Changes tab, and can be undone if nothing has changed it since.
- **Several servers:** save as many Pi-hole and AdGuard Home servers as you like and switch between them.
- **Private by design:** passwords are kept in the Android Keystore, and the app only talks to the servers you add. See [Privacy and security](#privacy-and-security).

## Supported servers

| | Pi-hole | AdGuard Home |
|---|---|---|
| Version | v6 or later (v5 isn't supported) | Current releases |
| Sign in with | Web password or app password | Username and password |
| Address to use | `http://192.168.1.10` | `http://192.168.1.10:3000` (the web interface, with its port) |
| Pause blocking | Yes | Yes (called "protection") |
| Rule types | Exact domain, regex | Exact domain, domain and subdomains, regex |
| Dashboard extras | Active clients, cached and forwarded counts | Not reported by AdGuard Home, so they show as "—" |

Support for more DNS services is possible; see [Architecture](docs/ARCHITECTURE.md#adding-a-new-server-type).

## How it compares

Other free and open-source apps already do a great job for one service each:

| App | For | License | Notes |
|---|---|---|---|
| [Pi-hole Client](https://github.com/tsutsu3/pi-hole-client) | Pi-hole (v6, v5 as legacy) | Apache-2.0 | On Google Play; Material You theming |
| [AdGuard Home Manager](https://github.com/JGeek00/adguard-home-manager) | AdGuard Home | Apache-2.0 | Android and desktop; also manages filter lists, per-client settings, DHCP, DNS and rewrites |

On iOS, closed-source apps such as Pi-hole Remote and AdGuard Home Remote cover each service, some with paid upgrades.

HoleWatch's difference is that **one app covers both Pi-hole and AdGuard Home**, which helps if you run both or want to switch without changing apps. It is MIT-licensed and written in TypeScript with React Native. It does fewer things than those dedicated apps today (see [Features](#features)), so if you only run one service and need its full settings, one of them may suit you better.

This comparison is based on the projects' public pages when this was written and may be out of date. Corrections are welcome.

## Install

HoleWatch is for Android, and isn't on an app store yet.

- **Download:** get the APK from the [Releases page](https://github.com/archmill/holewatch/releases), once there is a release. Each release lists the SHA-256 checksum of its files.
- **Updates:** [Obtainium](https://github.com/ImranR98/Obtainium) can install from GitHub releases and tell you about new ones. Add `https://github.com/archmill/holewatch` as an app. HoleWatch itself never checks for updates.
- **Or build it yourself:** [`npm run build:apk`](docs/DEVELOPMENT.md#build-an-installable-apk).

## Connect to your server

1. Open the **Connect** tab, which is where the app starts the first time.
2. Choose **Pi-hole** or **AdGuard Home**.
3. Enter the server's address and password (AdGuard Home also needs a username).
4. Tap **Test Connection**, then **Add & Connect**.

Your phone needs to reach the server, for example on the same Wi-Fi or through [Tailscale](https://tailscale.com/) when you're away from home. Plain `http://` addresses work on a local network. If your server is reachable over `https://`, prefer that.

No server at hand? With no server saved, tap **Try with demo data** on the **Connect** tab to look around with made-up data. For development, `npm run demo` starts a fake Pi-hole and AdGuard Home with made-up data on your computer, so you can try the whole app. See [Try it without a server](docs/DEVELOPMENT.md#try-it-without-a-server).

## Privacy and security

- **No tracking.** HoleWatch has no analytics, no crash reporting and no accounts. It makes network requests only to the servers you add.
- **Passwords stay on your device**, in the Android Keystore (through `expo-secure-store`), not in plain storage.
- **Pi-hole sessions** are kept in memory only, and **AdGuard Home** sign-in uses HTTP Basic authentication on each request.
- **Plain HTTP is allowed** so the app can reach servers on your local network. Anyone on that network could read the traffic between your phone and the server, so use HTTPS or a VPN such as Tailscale if you don't fully trust the network.

To report a security problem, read [SECURITY.md](SECURITY.md). The full [privacy policy](docs/PRIVACY.md) is a draft until the app is published.

## FAQ

**Does HoleWatch work with Pi-hole v5?** No. It uses the Pi-hole v6 REST API.

**Can I use it away from home?** Yes, if your phone can reach the server. A VPN such as Tailscale or WireGuard is the safest way. Don't expose your Pi-hole or AdGuard Home to the internet.

**Does it replace the Pi-hole or AdGuard Home web interface?** No. It covers the everyday tasks (check the numbers, pause blocking, fix a blocked site). Settings such as blocklists, DHCP and upstream DNS stay in the web interface.

**Is there a mobile app for AdGuard Home?** AdGuard Home is managed through its web interface. HoleWatch adds a native mobile app for the everyday tasks, next to Pi-hole.

## Contributing

Bug reports, ideas and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md). To work on the code, see [Development](docs/DEVELOPMENT.md) and [Architecture](docs/ARCHITECTURE.md).

## Roadmap

Ideas, not promises:

- AdGuard Home features that Pi-hole doesn't have, such as parental control and Safe Search.
- Alerts and background checks.
- More DNS services.

Have a request? [Open an issue](https://github.com/archmill/holewatch/issues/new/choose).

## License

[MIT](LICENSE)

## Disclaimer

HoleWatch is a third-party app and an independent project. It isn't made by, affiliated with, endorsed by or sponsored by Pi-hole or AdGuard. Pi-hole, AdGuard and AdGuard Home are trademarks of their respective owners.
