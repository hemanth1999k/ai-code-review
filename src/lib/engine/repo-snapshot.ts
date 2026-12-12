import { promises as fsp } from "node:fs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import git, { type GitHttpRequest, type GitHttpResponse } from "isomorphic-git";
import http from "isomorphic-git/http/node";

import type { RepoHistory, RepoReader } from "./repo-tools";

/**
 * A copy of the repository at the tip of the pull request's branch, fetched in
 * one request, so a deep review can search every file instead of asking the
 * code host for them one at a time (which is slow and rate limited).
 *
 * Only the latest commit is fetched, nothing is checked out, and the download
 * is abandoned if it grows past a limit: a repository full of large assets
 * falls back to reading single files. The copy lives in the system temp folder
 * for the length of one review and is then removed.
 */
export interface Snapshot extends RepoReader {
  /** Every file was available to search, not a sample. */
  whole: true;
  /** The commit the copy is at. */
  commit: string;
  dispose(): Promise<void>;
}

export interface SnapshotOptions {
  /** The repository's https clone address on the code host. */
  url: string;
  /** How the host's token signs in to git. */
  username: string;
  password: string;
  branch: string;
  /** Give up once the download passes this many bytes. */
  maxBytes: number;
  /** Give up after this long. */
  timeoutMs: number;
  /** Commits of history to fetch, for git_log and read_file_at. 1 means the latest commit only. */
  depth?: number;
}

const MAX_FILE_BYTES = 200_000;

class TooLarge extends Error {}

/** The normal HTTP client, but counting what comes back and stopping past the limit. */
function capped(maxBytes: number) {
  let seen = 0;
  return {
    async request(req: GitHttpRequest): Promise<GitHttpResponse> {
      const res = await http.request(req);
      const body = res.body;
      if (!body) return res;
      async function* counted(): AsyncGenerator<Uint8Array> {
        for await (const chunk of body as AsyncIterable<Uint8Array>) {
          seen += chunk.byteLength;
          if (seen > maxBytes) throw new TooLarge();
          yield chunk;
        }
      }
      return { ...res, body: counted() as unknown as GitHttpResponse["body"] };
    },
  };
}

/**
 * Fetches the copy, or returns null when the repository is too big, too slow,
 * or cannot be fetched. With history asked for, a copy that would be too big
 * with it is tried once more with the latest commit only.
 */
export async function fetchSnapshot(o: SnapshotOptions): Promise<Snapshot | null> {
  const depth = Math.max(1, Math.min(o.depth ?? 1, 500));
  const started = Date.now();
  const first = await fetchAt(o, depth);
  if (first || depth === 1) return first;
  const left = o.timeoutMs - (Date.now() - started);
  return left > 5_000 ? fetchAt({ ...o, timeoutMs: left }, 1) : null;
}

async function fetchAt(o: SnapshotOptions, depth: number): Promise<Snapshot | null> {
  if (!/^https:\/\/(bitbucket\.org|github\.com)\/[\w.-]+\/[\w.-]+\.git$/.test(o.url) || !o.branch || o.branch.startsWith("-")) return null;
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ai-code-review-"));
  const dispose = () => fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const clone = git.clone({
      fs,
      http: capped(o.maxBytes),
      dir,
      url: o.url,
      ref: o.branch,
      singleBranch: true,
      depth,
      noCheckout: true,
      noTags: true,
      onAuth: () => ({ username: o.username, password: o.password }),
      // A refused token must not turn into a prompt or a retry loop.
      onAuthFailure: () => ({ cancel: true }),
    });
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TooLarge()), o.timeoutMs);
    });
    // If the timeout wins, the clone is still running; do not let its later failure go unhandled.
    clone.catch(() => undefined);
    await Promise.race([clone, timeout]);

    const commit = await git.resolveRef({ fs, dir, ref: "HEAD" });
    const cache = {};
    let all: string[] | null = null;
    const paths = async () => (all ??= await git.listFiles({ fs, dir, ref: commit, cache }));

    const history: RepoHistory | undefined =
      depth > 1
        ? {
            async log(file, max) {
              try {
                const commits = await git.log({ fs, dir, ref: commit, ...(file ? { filepath: file } : {}), depth: max, cache });
                return commits.map((c) => ({ oid: c.oid, date: new Date(c.commit.committer.timestamp * 1000).toISOString().slice(0, 10), message: c.commit.message }));
              } catch {
                return [];
              }
            },
            async readAt(oid, file) {
              try {
                const { blob } = await git.readBlob({ fs, dir, oid, filepath: file, cache });
                if (blob.byteLength > MAX_FILE_BYTES || blob.includes(0)) return null;
                return Buffer.from(blob).toString("utf8");
              } catch {
                return null;
              }
            },
          }
        : undefined;

    return {
      whole: true,
      commit,
      dispose,
      history,
      async listFiles(folder) {
        const prefix = folder ? `${folder}/` : "";
        // Sizes are not known without opening each file, so they are left out here.
        return { files: (await paths()).filter((p) => p.startsWith(prefix)).map((p) => ({ path: p })), truncated: false };
      },
      async readFile(file) {
        try {
          const { blob } = await git.readBlob({ fs, dir, oid: commit, filepath: file, cache });
          if (blob.byteLength > MAX_FILE_BYTES || blob.includes(0)) return null;
          return Buffer.from(blob).toString("utf8");
        } catch {
          return null;
        }
      },
    };
  } catch {
    // Too big, too slow, a fork, a branch that is gone, a refused token: all mean "no copy".
    // Nothing from the error is kept, since it can carry the address that was fetched.
    await dispose();
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
