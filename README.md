<h1 align="center">
  <img src="docs/assets/voxpery-readme-logo.svg" alt="" width="140" height="96" /><br />
  Voxpery
</h1>

<div align="center">

**Voice, chat and screen sharing for your friend group, on a server you own.**

Open source, for the browser, Windows, macOS and Linux. A Discord alternative you run yourself, or use for free on voxpery.com.

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL%203.0-blue.svg)](LICENSE)
[![CI](https://github.com/emircanagac/voxpery/actions/workflows/ci.yml/badge.svg)](https://github.com/emircanagac/voxpery/actions/workflows/ci.yml)
[![Sponsor](https://img.shields.io/badge/sponsor-%E2%9D%A4-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/emircanagac)

[Try it in your browser](https://voxpery.com/register) · [Run your own server](#run-your-own-server) · [Download the desktop app](https://github.com/emircanagac/voxpery/releases/latest)

<img
  src="docs/assets/voxpery-demo.gif"
  alt="Voxpery demo: chatting, joining a voice channel and watching a shared screen"
  width="900"
/>

</div>

## What you get

- **Voice for every evening:** noise suppression, push-to-talk, and calls that survive short network drops.
- **Screen sharing up to 1080p at 60 fps:** encoded on your graphics card where possible, which leaves the processor to your game.
- **Chat that feels familiar:** channels, direct messages, files, GIFs, reactions, search and notifications, in English or Turkish.
- **Your rules:** roles and channel permissions, invite-only sign-up, reports, timeouts, AutoMod and an audit log.
- **Room to spare on a small server:** 1 GB of RAM is enough. The whole stack used [180 to 350 MB](docs/RESOURCE_USAGE.md) with four or five people in voice.
- **Private by default:** no telemetry, and notifications never contain the message. Export your data or delete your account at any time.

Deciding between platforms? See how Voxpery [compares with Discord, Element and Zulip](https://voxpery.com/compare).

## Run your own server

You need a 64-bit Linux server (x86-64 or arm64) with Docker and Docker Compose, and three DNS names that point to it:

```bash
git clone https://github.com/emircanagac/voxpery.git
cd voxpery
./scripts/ops/init_env.sh --web-domain chat.example.com --api-domain api.example.com \
  --livekit-domain livekit.example.com --node-ip <public IPv4 of this server>
docker compose -f docker-compose.yml -f docker-compose.proxy.yml up -d --no-build
```

The script writes the configuration with fresh secrets, and the bundled proxy gets the HTTPS certificates. Open your web address, create the first account and send your friends the invite link.

The [deployment guide](docs/DEPLOYMENT.md#public-server-with-https) lists the ports to open and covers updates, backups, email, Google sign-in and virus scanning.

<details>
<summary>Try it on your own computer first</summary>

```bash
git clone https://github.com/emircanagac/voxpery.git
cd voxpery
./scripts/ops/init_env.sh
docker compose up -d --build
```

This builds the images on your machine, which takes a few minutes. Then open [localhost:5173](http://localhost:5173).

</details>

## Desktop app

Download it for Windows, macOS or Linux (.deb, .rpm, Flatpak) from the [latest release](https://github.com/emircanagac/voxpery/releases/latest). It connects to voxpery.com, or to your own server through "Advanced: custom server" on the sign-in screen.

## Contribute

Voxpery is built with Rust, React, LiveKit, PostgreSQL, Redis and Tauri. Start with the [contributing guide](docs/CONTRIBUTING.md) and the [architecture overview](docs/ARCHITECTURE.md), see what comes next in the [roadmap](docs/ROADMAP.md), or browse [all documentation](docs/README.md).

Found a bug or have an idea? [Open an issue](https://github.com/emircanagac/voxpery/issues) or [start a discussion](https://github.com/emircanagac/voxpery/discussions). Please report security problems [privately](SECURITY.md).

## License and policies

Voxpery is licensed under [AGPL-3.0](LICENSE). voxpery.com has its own [Privacy Notice](docs/PRIVACY_NOTICE.md), [KVKK Notice](docs/KVKK_AYDINLATMA_METNI.md) and [Terms of Service](docs/TERMS_OF_SERVICE.md); if you run a server for others, publish yours from the [privacy template](docs/SELF_HOST_PRIVACY_TEMPLATE.md). Everyone here follows the [Code of Conduct](docs/CODE_OF_CONDUCT.md).
