# Security policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems. Use GitHub's private vulnerability reporting instead: the **Security** tab of this repository → **Report a vulnerability**.

Include what you found, how to reproduce it, and the impact you expect. You'll get an acknowledgement within a few days.

## Scope

In scope: anything that lets someone bypass webhook signature checks, the repository allow-list or sign-in; read or leak tokens, keys or other repositories' code; make the bot act on another repository or edit people's comments; or inject instructions that change what the reviewers do or post.

How the app protects itself, and what it sends where, is described in [docs/security.md](docs/security.md).
