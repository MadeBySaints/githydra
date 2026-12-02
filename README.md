<p align="center"><img src="brand/githydra-logo-web.png" alt="Githydra" width="320"></p>

# Githydra

A free, local-first Git client. No accounts, no paywalled features, no telemetry.

| Folder | What |
|---|---|
| `app/` | Desktop UI (React + TS + Vite). Tauri 2 + Rust (`git2`) backend goes in `app/src-tauri`. |
| `site/` | Landing page (todo). |
| `docs/` | Plan and decisions. |

## Run the UI
```
cd app && pnpm install && pnpm dev
```

## Design
Theme tokens come from BoardHydra (`app/src/index.css`): dark violet, gold accent, Cinzel + Inter.
