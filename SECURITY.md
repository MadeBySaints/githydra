# Security

Githydra runs on your machine and talks to the services you connect it to.
Tokens are stored in the operating system keychain, never in a config file,
a log or `localStorage`.

## Reporting a vulnerability

Please do **not** open a public issue for a security problem. Instead, use the
[GitHydra security report form](https://hydrasoftware.dev/contact?reason=githydra-security),
or email <githydra-reports@hydrasoftware.dev>.

The full [security policy](https://hydrasoftware.dev/security) covers testing rules and safe harbor.

Please include the version (Settings → About), your operating system, and the
steps to reproduce. We aim to acknowledge a report within a few days.

## Scope

The desktop application, its Rust backend and the built-in MCP server. The
project's Forgejo mirror at `git.hydrasoftware.dev` is infrastructure; report problems
there through the same private channel.

## What is never a vulnerability

- The app shelling out to your own `git` binary with the arguments you asked
  for. That is the design: hooks, credentials, SSH keys and proxies behave as
  they do on the command line.
- Network requests to a service you configured and authenticated with your own
  token.
- A local attacker who can already read your user account or your keychain.
