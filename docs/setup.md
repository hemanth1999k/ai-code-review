# Setup and deployment

## Run it locally (5 minutes)

1. Install Node 20+ and pnpm 10+.
2. ```bash
   pnpm install
   pnpm dev
   ```
3. Open <http://localhost:3000> and follow the guided setup:
   1. **Your account**: an admin password (and optionally a reviewer password for the team). Until this is set, anyone who can reach the page can run setup, so do it first.
   2. **Code host and repositories**: paste a token (below) and list the repositories the app may touch. The token is checked live against them.
   3. **Models**: add one or more providers. Each key is checked against the provider before it's saved.
   4. **Cost and strictness**: the cost cap per review, the lowest severity worth a comment, the review team and verifier, and optionally a database and background jobs.
   5. **Comment trigger**: the word people type (`/ai-review`). The webhook needs a public address, so leave it for now on localhost.
   6. **First review**: paste a pull request link and press **Preview only**. Nothing is written to the pull request.

Settings are saved to `.data/settings.json` (owner-only, gitignored) and apply without a restart. Environment variables work too; a value saved in the app wins.

To configure by hand instead: `cp .env.example .env.local` and fill it in.

The `package.json` scripts call each tool with `node node_modules/...` rather than relying on `PATH`, so they also work in folders whose path contains a `:`.

## Tokens

### GitHub

Create a **fine-grained personal access token** (or use a GitHub App installation token) with access to only the repositories you'll review:

| Permission | Access | Why |
|---|---|---|
| Metadata | Read | Required |
| Contents | Read | Read changed files; copy the repository for deep reviews |
| Pull requests | Read and write | Read the diff; post comments on lines |
| Issues | Read and write | Post and update the summary comment |
| Webhooks | Read and write | Only for the comment trigger (switching a repository on installs the webhook) |

Comments are posted as the token's owner: use a dedicated bot account for teams. github.com only (not GitHub Enterprise Server).

Repository entry: `github:owner/repo`.

### Bitbucket Cloud

A workspace or repository **access token** with Repositories: Read, Pull requests: Write, Webhooks: Read and write. Add Repositories: Admin if you want the "can this person write?" check enforced on comment triggers.

Repository entry: `bitbucket:workspace/repo`.

## Deploy

Any host that runs Next.js on Node works. On Vercel:

1. Import the repository.
2. Add the environment variables from `.env.example` you use.
3. Set `WEBHOOK_BASE_URL` to the deployed address (origin only, `https://…`, no path) and `WEBHOOK_SECRET` to a long random string (`openssl rand -hex 32`).
4. Deploy, sign in as admin, open **Repositories**, and switch each repository on. That installs the webhook; switching off removes it.

For the full multi-agent pipeline in production, add:

- **Postgres** (`DATABASE_URL`: Neon, Supabase, Vercel Postgres, RDS…) for history and memory. Tables are created on first use. See [database.md](database.md).
- **Inngest** (`INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, or the Vercel integration) so each agent runs as its own durable step. The endpoint is `/api/inngest`. See [background-jobs.md](background-jobs.md).

Without Inngest, reviews run inside the request; the routes allow 300 seconds, so your hosting plan must allow that function duration. A deep review also needs a writable temp folder and memory for a repository copy up to `DEEP_MAX_CLONE_MB`.

## Commands

```bash
pnpm dev                 # run locally
pnpm build && pnpm start # production build
pnpm test                # unit tests
pnpm typecheck
EVAL_FAKE=1 pnpm eval    # the eval harness against a scripted model (free)
pnpm eval                # the eval with your real models (costs money)
```
