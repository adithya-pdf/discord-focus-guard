<div align="center">

# 🛡️ Discord Focus Guard

### Keep your attention. Keep your choices.

A Tampermonkey userscript that adds a personal focus budget to Discord: gentle blur as time runs low, a cooldown when it runs out, and a deliberate emergency pass when you really need one.

[Features](#-how-it-works) · [Install](#-install) · [Use it](#-using-the-guard) · [Settings](#-defaults-you-can-change) · [Privacy](#-privacy)

![Platform: Discord Web](https://img.shields.io/badge/platform-Discord%20Web-5865F2?style=flat-square&logo=discord&logoColor=white)
![Runs with: Tampermonkey](https://img.shields.io/badge/userscript-Tampermonkey-DBA800?style=flat-square)
![No build step](https://img.shields.io/badge/build-none-9AD1B5?style=flat-square)

</div>

---

## ✨ How it works

Choose a server to watch. Focus Guard tracks time there while the Discord tab is visible and its settings panel is closed. Near the end of your stare budget, the chat gradually blurs. When the budget runs out, chat is blurred and temporarily blocked until the cooldown ends.

```text
40 seconds of focus  ──►  gentle blur near the end  ──►  cooldown
        │                                                   │
        └── whitelist a channel                    hold 5s for a pass
```

### The useful bits

- **Per-server focus budget** — track time on servers you choose to blacklist.
- **Progressive blur** — the chat starts to soften during the final 10 seconds.
- **Cooldown lockout** — when the budget is spent, the chat is blurred until the timer expires.
- **Channel whitelist** — keep selected channels available while the rest of that server stays guarded.
- **Typing slowmode** — add a pause between message sends on watched servers.
- **Emergency pass** — press and hold for five seconds to intentionally unlock the current server for a while.
- **One-click controls** — open the Focus Guard panel from its small status pill beside Discord’s inbox.
- **Managed lists** — review and remove watched servers and whitelisted channels from the panel.

## 👀 UI previews

These illustrative previews show the Focus Guard panel and the cooldown overlay. Server and channel names are placeholders; the Discord page behind them is simplified.

<p align="center">
  <img src="screenshots/settings-panel.svg" alt="Focus Guard settings panel with adjustable timers and server/channel lists" width="49%">
  <img src="screenshots/lockout-screen.svg" alt="Watched Discord chat blurred during the cooldown, with a timer and whitelist shortcut" width="49%">
</p>
## 🚀 Install

1. Install the [Tampermonkey browser extension](https://www.tampermonkey.net/) if you don't already use it.
2. Open [`discord-focus-guard.user.js`](discord-focus-guard.user.js).
3. Copy the whole file into a new Tampermonkey script and save it.
4. Refresh [Discord in your browser](https://discord.com/app).

The script matches `*.discord.com`. It has no build step and uses Tampermonkey's built-in storage grants.

## 🎛️ Using the guard

1. Open a Discord server and click the **Focus Guard** pill beside the inbox.
2. Choose **Blacklist Server** to start tracking focus time there.
3. Adjust the budget, cooldown, typing delay, or pass length to fit your day.
4. Whitelist channels you want to leave accessible.
5. If you need to override a lockout, hold **Emergency Pass** for five seconds.

The timer pauses while the browser tab is hidden or the Focus Guard panel is open. Settings and watched-server state are saved by Tampermonkey on this device.

## ⚙️ Defaults you can change

| Setting | Default | What it controls |
| --- | ---: | --- |
| Stare budget | 40 seconds | Time on a watched server before lockout |
| Lockout | 15 minutes | How long chat stays blurred after the budget runs out |
| Typing slowmode | 60 seconds | Minimum pause between sent messages |
| Emergency pass | 5 minutes | How long a held pass temporarily lifts the lockout |
| Pass gesture | 5-second hold | Prevents an accidental one-click override |

These values are editable in the settings panel. The script also sets reasonable input bounds so a stray value can't turn the timer into something enormous.

## 🔒 Privacy

Focus Guard stores its settings and timers through Tampermonkey's local userscript storage. The script does not need an account, a backend, or a build service.

## 🧩 Compatibility note

This targets Discord's web app and its current page structure. Discord can change its interface at any time; if the status pill or chat effects stop appearing after a UI update, the selectors in the userscript may need maintenance.

## 📁 In this repo

```text
discord-focus-guard/
├── README.md
└── discord-focus-guard.user.js
```

<div align="center"><sub>A small speed bump between you and one more scroll. 🛡️</sub></div>

