# Coco IPTV

[Français](README.md) · **English**

A free and open-source IPTV player, made for watching your own subscription comfortably
on **Windows**, **Linux**, **Android** (phone, tablet, TV box, projector) and **iPad**.
It plays **Xtream Codes** servers and **M3U** links.

One interface for every device: the same screens and the same player everywhere.

> **Coco IPTV is only a player.** It does not provide, host or list any channel, movie or series.
> Everyone enters the address and credentials of **their own subscription**.
> Only use it with content you are legally allowed to access.

![Home, with a featured movie and the navigation bar at the top](docs/accueil.png)

| | |
| --- | --- |
| ![Recently added movies and Top 10](docs/accueil-rangees.png) | ![Series page with its episodes](docs/serie.png) |
| ![All movies, by category](docs/films.png) | ![Live TV with the program guide](docs/tv-en-direct.png) |

On a phone, navigation moves to the bottom:

![Home and a series page on a phone](docs/telephone.png)

*Screenshots taken with a demo server: the movies, series and channels shown are made up.*

## Download

Latest version: [**Releases**](../../releases/latest) tab.

| Device | File | Install |
| --- | --- | --- |
| Windows | `Coco-IPTV-Setup-x.y.z.exe` | Double-click. The installer is not signed: "Windows protected your PC" → **More info** → **Run anyway**. |
| Android (phone, tablet, TV box) | `Coco-IPTV.apk` | Allow "unknown sources", then open the file. For a TV box see [docs/android.md](docs/android.md) (French). |
| iPad | `Coco-IPTV.ipa` | With iloader ("Import IPA") or SideStore, signed with your Apple ID. |
| Linux | build it: `npm run dist:linux` | See [Develop](#develop). |

On first launch, enter the server address, username and password,
or paste your M3U link `get.php?username=…&password=…`.

## Features

**Watching**

- **Home**: large picture of the featured movie, "Continue watching" (with the next episode of a series),
  recent channels, My list, recently added, Top 10 by rating and rows by category.
- **Navigation bar at the top** on computers, tablets and TVs, tabs at the bottom on phones.
- **Movies and series**: categories grouped by language when the provider prefixes them ("|FR|", "|EN|"…),
  sorting, filter, pages with seasons and episodes.
- **Live TV**: channels with the current and next programs, favorites, recent channels.
- **One search** for titles, channels, categories, studios and actors.
  It tolerates typos ("avangers") and understands genres ("comedy", "horror movies").

**The same player everywhere**

- Audio and subtitles, ±10 s, automatic "Next episode", episode picker without leaving the video.
- Previous channel, sleep timer, audio delay.
- Playback resumes where you stopped, even after closing the app.
- After a long pause, the video is reopened cleanly at the same spot.
- mpv on PC, VLC on Android, Apple's player or VLC on iPad.
- Send to the TV: Chromecast from Android, AirPlay from the iPad.

**On a TV box or projector**

- Everything works with the remote, with an on-screen keyboard.
- Your phone can be used as a remote and keyboard (QR code, over your own Wi-Fi).
- A lighter interface for low-power devices.

**Also**

- Download movies and episodes (or a whole season) to watch them offline.
  Only real video files are kept: the start of each file is checked before anything is written.
- Several profiles (servers or accounts), password encrypted by the operating system.
- Adult categories can be hidden.
- The catalog opens instantly, even when the server is slow.
- A banner tells you when the IPTV server stops answering.
- Interface in French and English.

### Search in any language, no account needed

An English title finds the movie under its French name ("The Hangover" finds "Very Bad Trip"), and a studio or actor
name opens the list of their titles in your catalog. Nothing to set up: the search uses
[Wikidata](https://www.wikidata.org), Wikipedia's free database. Wikidata only receives the words you search for.

### Richer pages with TMDB (optional)

With a free [TMDB](https://www.themoviedb.org) key (create an account, request an API key for personal use,
then paste it in **Settings**), Coco IPTV uses TMDB for a more complete search, and enriches movie and series
pages: HD backdrops, trailers, cast with photos, collections, similar titles (only those in your catalog),
missing posters. The key is encrypted like the password. TMDB only receives the titles and names you search for,
never your IPTV server details.

## Privacy

No ads, no analytics, no tracking, no Coco IPTV account or server.
Your credentials stay on your device. Details: [privacy policy](docs/politique-confidentialite.md#coco-iptv-privacy-policy-english).

## What's next

- Microsoft Store, then Google Play (phones, tablets and Android TV).
- Apple's App Store later.

Ideas and feedback are welcome in the **Issues** tab.

## Develop

Requires [Node.js](https://nodejs.org) 22 or newer.

```bash
npm install               # once
npm run mock              # fake Xtream server on http://localhost:8787 (any credentials)
npm run dev               # desktop app with hot reload
npm run web               # interface only, in the browser (demo mode); add ?tv to the address
                          # to browse it with the keyboard like a TV box
npm run app               # build the interface and open the app (Linux: sudo apt install mpv)
```

To test without touching your real profile: `NOVA_USER_DATA=/tmp/nova-test npm start`.
The fake server also serves a fake TMDB: start the app with `NOVA_TMDB_BASE=http://localhost:8787/3`
and any 32-character hexadecimal key.

### Tests

```bash
npx playwright install chromium   # once: test browser
npm run check                     # everything: types, logic tests (Vitest) and interface tests (Playwright)
```

Interface tests run on PC, iPad and TV box screens (with the remote), against the fake server.
Video players are checked by hand: [docs/checklist-lecteurs.md](docs/checklist-lecteurs.md) (French).

### Other platforms

- **Android**: Capacitor (`android/`), playback with libVLC (`PlayerActivity.java`). Android SDK in
  `~/Android/Sdk`, then `npm run android`. Signing: [docs/android.md](docs/android.md).
- **iPad**: Capacitor (`ios/`), players `NovaPlayer.swift` (Apple) and `NovaVLCPlayer.swift` (MobileVLCKit).
  Built on a Mac; run `npm run ios:sync` after an interface change.
- **Windows**: `npm run dist:win` on Windows, with `mpv.exe` in `vendor/mpv/`.
- **Linux**: `npm run dist:linux` (AppImage in `release/`).

GitHub Actions builds the Windows installer, the APK and the IPA for each `vX.Y.Z` tag
(`.github/workflows/`). The APK is signed with the project key, kept in the repository secrets.

The code comments and most docs are in French.

### Layout

```
electron/   PC engine: window, security, Xtream client, encrypted storage, mpv control
src/        React interface, shared by every platform
android/    Android app (Capacitor + libVLC)
ios/        iPad app (Capacitor + Apple and VLC players)
tests/      logic (unit) and interface (e2e) tests
tools/      fake Xtream and TMDB server, branding and screenshot tools
```

## Security

- Password encrypted by the system keychain, never sent back to the interface.
- Isolated interface (no Node or file access), strict content security policy.
- Everything from the IPTV server is treated as data: never run as code or HTML, size and time limits,
  images refused when they target the local network.
- mpv runs locked down (`--no-config`, `--load-scripts=no`, `--ytdl=no`).

Report a vulnerability: [SECURITY.md](SECURITY.md).

## Contributing

Bug reports and suggestions are welcome: [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Coco IPTV is free software under the [GNU GPL version 3 or later](LICENSE).
Software shipped with the apps (mpv, VLC, Electron, Inter font…) keeps its own license:
see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

This product uses the TMDB API but is not endorsed or certified by TMDB.
