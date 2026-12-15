<p align="center"><img src="brand/githydra-logo-web.png" alt="Githydra" width="320"></p>

<p align="center"><b>A free, local-first Git client.</b><br>
No account, no telemetry, no paid tier. Your repositories stay on your machine.</p>

<p align="center">
<a href="https://github.com/MadeBySaints/githydra/releases/latest">Download</a> ·
<a href="#build-from-source">Build from source</a> ·
<a href="https://git.hydrasoftware.dev/madebysaints/githydra">Forgejo mirror</a>
</p>

![The commit graph of a sample repository: branches, tags, remote refs, four authors and a working tree with staged, unstaged and untracked files](brand/screens/graph.png)

Githydra is a desktop Git client: a Tauri 2 shell, a Rust backend and a React
front end. History reads go through `git2`; anything that changes a repository
or talks to a server runs the real `git` binary, so hooks, commit signing,
credential helpers, SSH keys and proxy settings behave exactly as they do on
the command line.

## What's inside

| Area | What you get |
|---|---|
| **Commit graph** | Lanes, branch and tag pills, remote refs, avatars, change bars. Toggle the columns you need and drag the rest to the width you like. |
| **Staging and commits** | Stage whole files, single hunks or selected lines; commit, amend, sign off. Commits run the real `git commit`. |
| **Diffs** | Unified, split or word diff, in-app file editing, image diffs, blame and per-file history. |
| **History** | Search the whole history, compare revisions, reflog, dry-run merge preview, interactive rebase, cherry-pick, revert, reset. |
| **Everything else git** | Branches, remotes, upstreams, tags, stashes, submodules, worktrees, LFS, bisect, Gitflow, patches and notes. |
| **Code hosts** | GitHub, GitLab, Forgejo / Gitea, Bitbucket and Azure DevOps: pull requests, issues, CI status and a Launchpad across them. |
| **Issue trackers** | Jira and Linear issues, with branch-from-issue. |
| **Editors** | Detects installed editors and opens a file at the right line. |
| **AI, your key** | Commit messages, commit explanations and PR text through Anthropic, OpenAI, Gemini or any OpenAI-compatible endpoint. |
| **Agents** | A built-in MCP server (`githydra mcp`) exposes 14 git tools to coding agents, with no destructive ones. |
| **Cloud, optional** | Share patches and back up through a folder in your own Drive, OneDrive or Dropbox account. |
| **The app** | Workspaces, a tab per repository, terminals, a command palette and six themes. |

## A look around

**Commit details.** Pick any commit to see its message, author, tags and changed
files, with the full patch underneath.

![A commit selected in the graph, with its message and changed files in the right panel](brand/screens/commit.png)

**Diffs and staging.** Unified, split or word view; stage or unstage a hunk, or
select the lines you want. Blame and file history are one click away.

![A working-tree diff for a modified markdown file, with Stage hunk and line selection](brand/screens/diff.png)

**Columns on your terms.** Hide the fields you never read and drag the others
wider; the graph keeps its lanes aligned while you do it.

![The graph with the Author and When columns hidden and the Branch / Tag column widened](brand/screens/columns.png)

**Settings.** Themes, text size, density, panel widths and the update check.

![The settings dialog over the commit list](brand/screens/settings.png)

**Six themes**, including a light one that keeps the whole layout.

![The same repository in the light theme](brand/screens/light.png)

## Download

Installers for Windows (`.exe`, `.msi`) and Linux (`.AppImage`, `.deb`, `.rpm`)
are attached to the [latest release](https://github.com/MadeBySaints/githydra/releases/latest).
There is no macOS build yet.

You need Git on your `PATH`. Version 2.38 or newer is recommended for the merge
preview; older versions work, with a notice. On Windows, WebView2 comes with
Windows 10 and 11.

## Build from source

Node 20.19+ (or 22.12+), pnpm and a Rust toolchain are required.

```
cd app
pnpm install
pnpm tauri dev
```

`pnpm dev` runs the UI alone in a browser with a placeholder backend, which is
handy for styling but cannot touch a repository.

## Where your data goes

- Nothing leaves your machine unless you connect a service. There is no
  analytics, no crash reporting and no account.
- Tokens for code hosts and trackers are kept in the operating system keychain,
  never in a config file, a log or `localStorage`.
- The optional AI features use your own provider key and send only what you ask
  them to work on.
- Cloud sharing is off until you pick a folder; it writes patches and backups
  into that folder and nothing else.

## Repository layout

| Path | What |
|---|---|
| `app/` | The desktop app: React + TypeScript UI and the Tauri 2 + Rust backend in `app/src-tauri`. |
| `site/forgejo/` | Landing page, theme and logo for the project Forgejo server. |
| `brand/` | Logo originals, marks and the screenshots above. |
| `.github/workflows/` | `release.yml` (tag-triggered installers) and `ci.yml` (type check, tests, lint, Rust tests). |

Githydra is at 0.1.x: usable day to day, still moving. Bug reports and pull
requests are welcome on [GitHub](https://github.com/MadeBySaints/githydra);
see [CONTRIBUTING.md](CONTRIBUTING.md) for the checks to run, and
[SECURITY.md](SECURITY.md) to report a vulnerability privately.

Githydra is released under the [MIT licence](LICENSE).
