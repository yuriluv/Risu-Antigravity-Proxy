# Risu-Antigravity Proxy

A standalone **OpenAI-compatible local proxy server and web dashboard** for Google Antigravity, designed to run directly in **Termux (Android)** or any Node.js environment without requiring a RisuAI plugin.

> Forked and refactored from [kangjoseph90/Risu-Antigravity](https://github.com/kangjoseph90/Risu-Antigravity).  
> Instead of running inside RisuAI's plugin sandbox (`Plugin API v3`), this project hosts a local `/v1` OpenAI-compatible endpoint alongside a Svelte control dashboard so you can connect via RisuAI's built-in **Custom (OpenAI-compatible)** provider—or any other OpenAI-compatible client.

## Disclaimer

This is an unofficial, community-developed fork. It is not affiliated with, endorsed by, or supported by Google or the RisuAI project.

- Use this software at your own risk. It is provided "as is", without warranties of availability, compatibility, or continued access.
- Use of an unofficial integration may result in account restrictions or suspension.
- The maintainers are not responsible for account actions, service interruptions, data loss, or other consequences arising from using this project.

## Key Differences from Upstream

- **No RisuAI Plugin Required**: Eliminates Plugin API version coupling, sandbox/`nativeFetch` restrictions, and manual `.js` plugin re-imports.
- **OpenAI-Compatible Endpoint (`/v1`)**: Works natively with RisuAI `Custom (OpenAI-compatible)`, SillyTavern, and standard OpenAI SDK clients.
- **Termux-Friendly**: Pure JavaScript/TypeScript dependencies only (no native C++ addons like `better-sqlite3`).
- **Unified Localhost Dashboard**: Preserves the familiar tabbed UI (`Chat`, `Memory`, `Emotion`, `Translate`, `Other`), token status indicators, and JSON backup/restore in a standalone web app.

## Features

- **Authentication & Token Management**: Handles login, token expiration tracking, and automatic refreshing on the server side (`./data/auth.json`).
- **Profile Aliases & Suffix Routing**:
  - Use profile aliases configured in the dashboard (`antigravity-chat`, `antigravity-memory`, `antigravity-emotion`, `antigravity-translate`, `antigravity-other`).
  - Or pass a model ID directly with an optional reasoning suffix (e.g., `model-name:high`, `model-name:low`).
- **RisuAI-Friendly Output**: Optional `<think>...</think>` wrapping for reasoning/thought parts and full SSE streaming support.
- **Connection Tester**: Built-in quick test (`hi`) from the dashboard to verify end-to-end authentication and model responses.
- **Backup & Restore**: Export and import configuration presets as JSON.

## Quick Start (Termux / Node.js)

### Prerequisites

- Node.js 20+ (on Termux, use F-Droid or GitHub Releases version of Termux and install via `pkg install -y git nodejs-lts`)

### Installation & Build

```bash
git clone https://github.com/yuriluv/Risu-Antigravity-Proxy.git
cd Risu-Antigravity-Proxy
npm install
npm run build
```

### Run

```bash
# On Termux (recommended: keeps server alive in background)
bash start-termux.sh

# Or standard Node.js start
npm start
```

Open **`http://localhost:6002`** in your browser to log in, configure model tabs, and copy your RisuAI connection details.

### Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `6002` | Port for both the web dashboard and `/v1` API |
| `HOST` | `127.0.0.1` | Bind address (set to `0.0.0.0` for LAN/Tailscale access) |

> **Security note**: `./data/` stores local config and auth tokens (`0600`) and is excluded via `.gitignore`. Never commit `./data/` or `.env` files to a public repository.

## Connecting to RisuAI

1. Open RisuAI → **Settings** → **Model** → select **Custom (OpenAI-compatible)**.
2. Fill in the connection fields (copyable directly from the dashboard):
   - **Base URL**: `http://localhost:6002/v1` (or `http://localhost:6002/v1/chat/completions` depending on RisuAI input format)
   - **Model**: `antigravity-chat` (or `antigravity-translate`, `antigravity-memory`, etc.)
   - **API Key**: Enter the local key configured in the dashboard, or any placeholder string (e.g., `local`) if local key verification is disabled.

## Credits & License

- Upstream project: [kangjoseph90/Risu-Antigravity](https://github.com/kangjoseph90/Risu-Antigravity)
- Licensed under the [MIT License](LICENSE).
