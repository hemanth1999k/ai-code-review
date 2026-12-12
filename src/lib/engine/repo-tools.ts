import type { CompletionTools, ToolSpec } from "./providers/types";
import { redact } from "./redact";
import { skipReason } from "./skip";

/**
 * The lookups a deep review may make into the rest of the repository, at the
 * commit being reviewed. Read-only, limited in number, and every path is
 * checked before it reaches the code host.
 *
 * When the repository could not be copied, search_code reads the files under a
 * folder one request at a time and looks through them itself. That is why it
 * asks for a folder and why the number of files read is capped.
 */
export interface RepoReader {
  /** Files under a folder. Size is given when it is known without opening the file. */
  listFiles(dir: string, depth: number): Promise<{ files: { path: string; size?: number }[]; truncated: boolean }>;
  /** A file's text, or null when it is missing, too large, or not text. */
  readFile(path: string): Promise<string | null>;
  /** Present when the copy carries history (a deep review with a repository copy). */
  history?: RepoHistory;
}

export interface RepoHistory {
  /** Recent commits that touched a path (or the whole repository for ""), newest first. */
  log(path: string, max: number): Promise<{ oid: string; date: string; message: string }[]>;
  /** A file's text at an earlier commit, or null. */
  readAt(oid: string, path: string): Promise<string | null>;
}

/** Looks up known vulnerabilities for one package version. Injected so tests and air-gapped deployments can swap it. */
export type DependencyChecker = (ecosystem: string, name: string, version: string) => Promise<string>;

export interface RepoToolLimits {
  /** Lookups in total, across all three tools. */
  maxLookups: number;
  /** Files fetched in total, across searches and reads. */
  maxFilesRead: number;
  /** Stop looking things up after this moment (epoch ms). */
  deadline: number;
  /** Files one search may open. Small when each file is a request, large when the repository is at hand. */
  searchFileCap: number;
}

export interface RepoToolStats {
  lookups: number;
  filesRead: number;
  exhausted: boolean;
  /** True when the whole repository was at hand, false when files were fetched one by one. */
  whole?: boolean;
}

const str = { type: "string" } as const;
const optionalInt = { type: ["integer", "null"] } as const;
const strict = (properties: Record<string, unknown>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });

export const REPO_TOOL_SPECS: ToolSpec[] = [
  {
    name: "list_files",
    description: 'Lists files under a folder of the repository, a few levels down, with sizes. Use "" for the top of the repository.',
    schema: strict({ path: str }),
  },
  {
    name: "search_code",
    description:
      "Finds lines containing a piece of text (not a pattern; case is ignored) in the files under a folder; \"\" searches the whole repository. If the answer says only part of the folder was searched, name a narrower folder. Returns file, line number and the line.",
    schema: strict({ query: str, path: str }),
  },
  {
    name: "read_file",
    description: "Reads a file with line numbers. Pass null for both lines to start at the top; at most 300 lines come back per call.",
    schema: strict({ path: str, start_line: optionalInt, end_line: optionalInt }),
  },
];

/** Offered only when the reader can answer them. */
export const HISTORY_TOOL_SPECS: ToolSpec[] = [
  {
    name: "git_log",
    description: 'Recent commits that changed a file or folder ("" for the whole repository), newest first: short id, date and the first line of the message. Use it to see why code was written the way it was, or whether this change undoes an earlier fix.',
    schema: strict({ path: str }),
  },
  {
    name: "read_file_at",
    description: "Reads a file as it was at an earlier commit (an id from git_log), with line numbers. Pass null for both lines to start at the top; at most 300 lines come back per call.",
    schema: strict({ commit: str, path: str, start_line: optionalInt, end_line: optionalInt }),
  },
];

export const DEPENDENCY_TOOL_SPEC: ToolSpec = {
  name: "check_dependency",
  description:
    "Looks up known vulnerabilities (OSV.dev) for one package version that this change adds or upgrades. ecosystem is one of npm, PyPI, Go, Maven, crates.io, RubyGems, Packagist, NuGet, Pub, Hex. version is exact, e.g. 4.17.20.",
  schema: strict({ ecosystem: str, name: str, version: str }),
};

const ECOSYSTEMS = ["npm", "PyPI", "Go", "Maven", "crates.io", "RubyGems", "Packagist", "NuGet", "Pub", "Hex"];

/** The real checker: OSV.dev's public API. Sends only the package name and version. */
export const osvChecker: DependencyChecker = async (ecosystem, name, version) => {
  const res = await fetch("https://api.osv.dev/v1/query", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ package: { name, ecosystem }, version }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return "The vulnerability lookup failed. Carry on without it.";
  const data = (await res.json()) as { vulns?: { id: string; summary?: string; aliases?: string[]; database_specific?: { severity?: string } }[] };
  const vulns = data.vulns ?? [];
  if (vulns.length === 0) return `No known vulnerabilities for ${name}@${version} (${ecosystem}).`;
  const lines = vulns.slice(0, 15).map((v) => {
    const cve = (v.aliases ?? []).find((a) => a.startsWith("CVE-"));
    const sev = v.database_specific?.severity ? ` [${v.database_specific.severity}]` : "";
    return `- ${v.id}${cve ? ` / ${cve}` : ""}${sev}: ${(v.summary ?? "no summary").slice(0, 200)}`;
  });
  return `${vulns.length} known vulnerabilit${vulns.length === 1 ? "y" : "ies"} for ${name}@${version} (${ecosystem}):\n${lines.join("\n")}${vulns.length > 15 ? "\n(more not shown)" : ""}`;
};

const EXHAUSTED = "The lookup budget for this review is used up. Finish the review with what you have, and say in limitations what you could not check.";
const MAX_FILE_BYTES = 200_000;
const SEARCH_MATCH_CAP = 40;
const READ_LINE_CAP = 300;
const LIST_CAP = 300;

const CODE = /\.(py|ts|tsx|js|jsx|mjs|cjs|go|java|kt|rb|php|cs|rs|swift|sql|sh|vue|svelte)$/i;
const NOT_TEXT = /\.(png|jpe?g|gif|webp|ico|svg|pdf|zip|gz|tgz|tar|jar|war|woff2?|ttf|eot|otf|mp[34]|mov|wav|ogg|bin|exe|dll|so|dylib|pyc|class|lock|map|min\.js|min\.css|snap|parquet|csv|ipynb)$/i;

/** A repository path the model named: relative, no climbing out, nothing odd. Null when unusable. */
export function cleanPath(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 400 || input.includes("\u0000") || input.includes("\\")) return null;
  const parts = input.trim().replace(/^\.?\/+/, "").replace(/\/+$/, "").split("/").filter((p) => p !== "" && p !== ".");
  if (parts.some((p) => p === "..")) return null;
  return parts.join("/");
}

const searchable = (f: { path: string; size?: number }) =>
  (f.size === undefined || (f.size > 0 && f.size <= MAX_FILE_BYTES)) && !NOT_TEXT.test(f.path) && skipReason(f.path, { binary: false }) === null;

async function inBatches<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

export interface RepoToolOptions {
  /** Offer check_dependency, answered by this. Absent: no dependency lookups. */
  dependencies?: DependencyChecker;
}

/** The names of the tools a reader supports beyond the three basic lookups, for the instructions. */
export function extraToolNames(reader: { history?: unknown }, opts: RepoToolOptions = {}): string[] {
  return [...(reader.history ? HISTORY_TOOL_SPECS.map((t) => t.name) : []), ...(opts.dependencies ? [DEPENDENCY_TOOL_SPEC.name] : [])];
}

export function repoTools(reader: RepoReader, limits: RepoToolLimits, maxRounds: number, now: () => number = Date.now, opts: RepoToolOptions = {}): CompletionTools & { stats(): RepoToolStats } {
  // Promises, so two lookups running side by side share one fetch and one count.
  const cache = new Map<string, Promise<string | null>>();
  const stats: RepoToolStats = { lookups: 0, filesRead: 0, exhausted: false };

  const spent = () => stats.lookups >= limits.maxLookups || stats.filesRead >= limits.maxFilesRead || now() >= limits.deadline;

  /** Fetches a file once; later asks are free. Null when the file budget has run out. */
  const fetchFile = async (path: string): Promise<string | null | undefined> => {
    const hit = cache.get(path);
    if (hit) return hit;
    if (stats.filesRead >= limits.maxFilesRead) return undefined;
    stats.filesRead += 1;
    const fetched = reader.readFile(path).catch(() => null);
    cache.set(path, fetched);
    return fetched;
  };

  const listFiles = async (dir: string) => {
    const listed = await reader.listFiles(dir, 3);
    // With the whole repository at hand a folder can list thousands of files: show the nearest levels only.
    const depth = dir ? dir.split("/").length : 0;
    const files = listed.files.filter((f) => f.path.split("/").length <= depth + 3);
    const truncated = listed.truncated || files.length < listed.files.length;
    if (files.length === 0) return `Nothing found under "${dir || "/"}". The folder may not exist.`;
    const shown = files.slice(0, LIST_CAP).map((f) => (f.size === undefined ? f.path : `${f.path} (${f.size} bytes)`));
    const more = files.length > LIST_CAP || truncated ? "\n(The listing was cut short. Name a deeper folder to see the rest.)" : "";
    return `${shown.join("\n")}${more}`;
  };

  const searchCode = async (query: string, dir: string) => {
    const needle = query.trim().toLowerCase();
    if (needle.length < 2 || needle.length > 200) return "The search text must be between 2 and 200 characters.";
    const { files, truncated } = await reader.listFiles(dir, 8);
    const candidates = files.filter(searchable).sort((a, b) => Number(CODE.test(b.path)) - Number(CODE.test(a.path)) || a.path.localeCompare(b.path));
    if (candidates.length === 0) return `No searchable files under "${dir || "/"}".`;

    const picked = candidates.slice(0, limits.searchFileCap);
    const matches: string[] = [];
    let total = 0;
    let read = 0;
    let ranOut = false;
    await inBatches(picked, 16, async (f) => {
      const text = await fetchFile(f.path);
      if (text === undefined) {
        ranOut = true;
        return;
      }
      read += 1;
      if (text === null) return;
      text.split("\n").forEach((line, i) => {
        if (!line.toLowerCase().includes(needle)) return;
        total += 1;
        if (matches.length < SEARCH_MATCH_CAP) matches.push(`${f.path}:${i + 1}: ${line.trim().slice(0, 200)}`);
      });
    });

    const notes: string[] = [];
    if (candidates.length > picked.length || truncated) notes.push(`Only ${read} of ${truncated ? "more than " : ""}${candidates.length} files under "${dir || "/"}" were searched. Name a narrower folder to cover the rest.`);
    else notes.push(`Searched ${read} file${read === 1 ? "" : "s"} under "${dir || "/"}".`);
    if (ranOut) notes.push("The file budget ran out part-way through.");
    if (total > matches.length) notes.push(`${total} matching lines; the first ${matches.length} are shown.`);
    const body = matches.length ? matches.sort().join("\n") : `No line contains "${query.trim()}".`;
    return `${redact(body).text}\n\n${notes.join(" ")}`;
  };

  const readFile = async (path: string, start: number | null, end: number | null) => {
    const text = await fetchFile(path);
    if (text === undefined) return EXHAUSTED;
    if (text === null) return `"${path}" could not be read: it is missing, too large, or not text.`;
    const lines = text.split("\n");
    const from = Math.max(1, Math.min(start ?? 1, lines.length));
    const to = Math.min(lines.length, Math.max(from, end ?? from + READ_LINE_CAP - 1), from + READ_LINE_CAP - 1);
    const body = lines.slice(from - 1, to).map((l, i) => `${from + i}  ${l}`).join("\n");
    return `${path}, lines ${from} to ${to} of ${lines.length}:\n${redact(body).text}`;
  };

  const gitLog = async (path: string) => {
    const commits = await reader.history!.log(path, 20);
    if (commits.length === 0) return `No history found for "${path || "/"}" in the commits that were fetched.`;
    const body = commits.map((c) => `${c.oid.slice(0, 10)} ${c.date} ${c.message.split("\n")[0].slice(0, 160)}`).join("\n");
    return `${redact(body).text}\n(Only recent history is available.)`;
  };

  const readFileAt = async (commit: string, path: string, start: number | null, end: number | null) => {
    if (!/^[0-9a-f]{7,40}$/i.test(commit)) return "commit must be a commit id from git_log.";
    if (stats.filesRead >= limits.maxFilesRead) return EXHAUSTED;
    stats.filesRead += 1;
    // Short ids from git_log are expanded against the recent history.
    const full = commit.length === 40 ? commit : (await reader.history!.log("", 200)).find((c) => c.oid.startsWith(commit.toLowerCase()))?.oid;
    if (!full) return `No commit "${commit}" in the history that was fetched.`;
    const text = await reader.history!.readAt(full, path);
    if (text === null) return `"${path}" did not exist at ${commit}, or is not text.`;
    const lines = text.split("\n");
    const from = Math.max(1, Math.min(start ?? 1, lines.length));
    const to = Math.min(lines.length, Math.max(from, end ?? from + READ_LINE_CAP - 1), from + READ_LINE_CAP - 1);
    const body = lines.slice(from - 1, to).map((l, i) => `${from + i}  ${l}`).join("\n");
    return `${path} at ${commit.slice(0, 10)}, lines ${from} to ${to} of ${lines.length}:\n${redact(body).text}`;
  };

  const checkDependency = async (args: Record<string, unknown>) => {
    const eco = ECOSYSTEMS.find((e) => e.toLowerCase() === String(args.ecosystem ?? "").toLowerCase());
    const name = typeof args.name === "string" ? args.name.trim() : "";
    const version = typeof args.version === "string" ? args.version.trim().replace(/^[v=^~]+/, "") : "";
    if (!eco) return `ecosystem must be one of ${ECOSYSTEMS.join(", ")}.`;
    if (!/^[@\w./:-]{1,214}$/.test(name) || !/^[\w.+-]{1,64}$/.test(version)) return "Give an exact package name and version.";
    return opts.dependencies!(eco, name, version);
  };

  const specs = [...REPO_TOOL_SPECS, ...(reader.history ? HISTORY_TOOL_SPECS : []), ...(opts.dependencies ? [DEPENDENCY_TOOL_SPEC] : [])];
  const n = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);

  return {
    specs,
    maxRounds,
    stats: () => ({ ...stats }),
    async run(name, input) {
      if (spent()) {
        stats.exhausted = true;
        return EXHAUSTED;
      }
      const args = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
      if (name === "check_dependency") {
        if (!opts.dependencies) return `There is no tool called "${name}".`;
        stats.lookups += 1;
        try {
          return await checkDependency(args);
        } catch {
          return "The vulnerability lookup failed. Carry on without it.";
        }
      }
      const path = cleanPath(args.path);
      if (path === null) return "That path is not usable. Give a path relative to the top of the repository, with no \"..\".";
      stats.lookups += 1;
      try {
        if (name === "list_files") return await listFiles(path);
        if (name === "search_code") return typeof args.query === "string" ? await searchCode(args.query, path) : "search_code needs a query.";
        if ((name === "git_log" || name === "read_file_at") && reader.history) {
          if (name === "git_log") return await gitLog(path);
          if (!path) return "read_file_at needs a file path.";
          const closed = skipReason(path, { binary: false });
          if (closed) return `"${path}" is not available to the review (${closed}).`;
          return await readFileAt(String(args.commit ?? ""), path, n(args.start_line), n(args.end_line));
        }
        if (name === "read_file") {
          if (!path) return "read_file needs a file path.";
          // The same files that are never sent in a normal review stay closed here: secrets, locks, binaries.
          const closed = skipReason(path, { binary: false });
          if (closed) return `"${path}" is not available to the review (${closed}).`;
          return await readFile(path, n(args.start_line), n(args.end_line));
        }
        return `There is no tool called "${name}".`;
      } catch {
        // Never the upstream error text: it could carry a URL or a response body.
        return "That lookup failed. Try a different path, or carry on without it.";
      }
    },
  };
}
