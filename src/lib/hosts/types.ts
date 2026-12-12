/**
 * A code host is where pull requests live: Bitbucket Cloud or GitHub. The
 * review engine and the publisher only ever talk to this interface, so adding
 * another host means writing one more file in this folder.
 */
export type HostId = "bitbucket" | "github";

export const isHostId = (v: unknown): v is HostId => v === "bitbucket" || v === "github";

export interface RepoRef {
  host: HostId;
  /** Bitbucket workspace, or GitHub owner. */
  owner: string;
  repo: string;
}

export interface PullRef extends RepoRef {
  number: number;
}

export interface PullRequest {
  title: string;
  description: string;
  state: string;
  author: string;
  url: string;
  /** Head commit of the source branch: the commit being reviewed. */
  head: string;
  sourceBranch: string;
  destinationBranch: string;
}

export interface HostComment {
  /** Opaque to callers. Only ever handed back to the host that produced it. */
  id: string;
  body: string;
  /** The comment this one replies to, if any. */
  parentId: string | null;
  /** For a comment on a line: the file and line it sits on. */
  path: string;
  line: number | null;
}

/** How to fetch a copy of a repository over git with the host's token. */
export interface GitAccess {
  url: string;
  username: string;
  password: string;
}

export interface InlineTarget {
  path: string;
  line: number;
  side: "new" | "old";
}

export interface RepoInfo {
  name: string;
  url: string;
}

export interface WebhookTarget {
  url: string;
  secret: string;
}

/** A comment event, reduced to what the reviewer needs. */
export interface CommentEvent {
  ref: PullRef;
  text: string;
  /** What canWrite() takes: a Bitbucket account id, or a GitHub login. */
  actorId: string;
  actorName: string;
}

export type EventResult = { kind: "comment"; event: CommentEvent } | { kind: "ignore"; reason: string };

export interface CodeHost {
  id: HostId;
  label: string;
  /** True when a token for this host is set. */
  configured(): boolean;
  /** Whether the host hides HTML comments in rendered markdown. Decides how the bot tags its comments. */
  hidesHtmlComments: boolean;

  getRepo(ref: RepoRef): Promise<RepoInfo>;
  getPullRequest(ref: PullRef): Promise<PullRequest>;
  getDiff(ref: PullRef): Promise<string>;
  /** A file's contents at one commit, or null when missing, too large, or not text. */
  getFileAt(ref: RepoRef, commit: string, path: string): Promise<string | null>;
  /** Files under a folder at one commit, for a deep review that could not copy the repository. */
  listFiles(ref: RepoRef, commit: string, dir: string, depth: number): Promise<{ files: { path: string; size?: number }[]; truncated: boolean }>;
  /** Where and how to copy the repository over git, or null when there is no token. */
  gitAccess(ref: RepoRef): GitAccess | null;

  listComments(ref: PullRef): Promise<HostComment[]>;
  createSummary(ref: PullRef, body: string): Promise<string>;
  updateSummary(ref: PullRef, id: string, body: string): Promise<void>;
  createInline(ref: PullRef, body: string, target: InlineTarget, commit: string): Promise<string>;
  deleteInline(ref: PullRef, id: string): Promise<void>;

  /** Can this person write to the repository? null when the token is not allowed to ask. */
  canWrite(ref: RepoRef, actorId: string): Promise<boolean | null>;

  /** A repository is "on" when it carries this app's webhook. */
  isEnabled(ref: RepoRef): Promise<boolean>;
  enable(ref: RepoRef, target: WebhookTarget): Promise<void>;
  disable(ref: RepoRef): Promise<void>;

  /** The header that carries the signature of a webhook body. */
  signatureHeader: string;
  /** Reads a verified webhook delivery. Never called before the signature check passes. */
  readEvent(headers: Headers, payload: unknown): EventResult;
}

/** Something that can be shown to the person asking. Never carries a token or a response body. */
export class HostError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export class HostNotConfigured extends Error {
  constructor(label: string, envName: string) {
    super(`${label} has no access token yet. Set ${envName}.`);
  }
}

export const str = (v: unknown) => (typeof v === "string" ? v : "");
