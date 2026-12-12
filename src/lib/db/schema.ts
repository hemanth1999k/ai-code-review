import { boolean, index, integer, pgTable, real, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

/**
 * The review history. Optional: without DATABASE_URL the app works as before,
 * with the pull request itself as its only memory.
 *
 * What is stored: which reviews ran and what they cost, the findings (title,
 * problem, fix, and the short quoted evidence, all taken from code that was
 * already redacted before any model saw it), dismissals and the replies that
 * gave them, and the team's memory notes. Never whole files, diffs or prompts.
 */
export const reviews = pgTable(
  "acr_reviews",
  {
    id: serial("id").primaryKey(),
    repo: text("repo").notNull(),
    pr: integer("pr").notNull(),
    head: text("head"),
    title: text("title"),
    url: text("url"),
    requestedBy: text("requested_by").notNull(),
    /** queued | running | posted | previewed | failed | busy | stale */
    status: text("status").notNull(),
    deep: boolean("deep").notNull().default(false),
    models: text("models"),
    costUsd: real("cost_usd"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    seconds: real("seconds"),
    /** The summary as posted (or as previewed). */
    summary: text("summary"),
    /** JSON: the agents, their models, findings and costs; the verifier's counts. */
    team: text("team"),
    /** JSON: the whole result as the web page shows it, for previews that ran in the background. */
    result: text("result"),
    error: text("error"),
    jobId: text("job_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("acr_reviews_repo_pr").on(t.repo, t.pr), index("acr_reviews_created").on(t.createdAt)],
);

export const findings = pgTable(
  "acr_findings",
  {
    id: serial("id").primaryKey(),
    reviewId: integer("review_id")
      .notNull()
      .references(() => reviews.id, { onDelete: "cascade" }),
    repo: text("repo").notNull(),
    pr: integer("pr").notNull(),
    fingerprint: text("fingerprint").notNull(),
    file: text("file").notNull(),
    line: integer("line"),
    category: text("category").notNull(),
    severity: text("severity").notNull(),
    cwe: text("cwe"),
    title: text("title").notNull(),
    problem: text("problem").notNull(),
    fix: text("fix").notNull(),
    evidence: text("evidence"),
    foundBy: text("found_by"),
    verdict: text("verdict"),
    verdictReason: text("verdict_reason"),
    /** inline | summary | minor | refuted */
    placement: text("placement").notNull(),
    /** open | dismissed | fixed | refuted */
    status: text("status").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("acr_findings_repo_pr").on(t.repo, t.pr), index("acr_findings_fp").on(t.repo, t.fingerprint)],
);

export const dismissals = pgTable(
  "acr_dismissals",
  {
    id: serial("id").primaryKey(),
    repo: text("repo").notNull(),
    fingerprint: text("fingerprint").notNull(),
    file: text("file").notNull(),
    category: text("category"),
    title: text("title"),
    reason: text("reason").notNull(),
    dismissedBy: text("dismissed_by"),
    pr: integer("pr"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("acr_dismissals_repo_fp").on(t.repo, t.fingerprint)],
);

export const memory = pgTable(
  "acr_memory",
  {
    id: serial("id").primaryKey(),
    repo: text("repo").notNull(),
    /** convention | trusted_helper | rule */
    kind: text("kind").notNull(),
    text: text("text").notNull(),
    /** manual | auto */
    source: text("source").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    /** For auto rules: the pattern they came from, so one is not proposed twice. */
    pattern: text("pattern"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("acr_memory_repo").on(t.repo), uniqueIndex("acr_memory_pattern").on(t.repo, t.pattern)],
);

/** Plain SQL for the same tables, run once at start-up: no migration tool needed. */
export const CREATE_SQL = `
CREATE TABLE IF NOT EXISTS acr_reviews (
  id serial PRIMARY KEY,
  repo text NOT NULL,
  pr integer NOT NULL,
  head text,
  title text,
  url text,
  requested_by text NOT NULL,
  status text NOT NULL,
  deep boolean NOT NULL DEFAULT false,
  models text,
  cost_usd real,
  input_tokens integer,
  output_tokens integer,
  seconds real,
  summary text,
  team text,
  result text,
  error text,
  job_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
ALTER TABLE acr_reviews ADD COLUMN IF NOT EXISTS result text;
CREATE INDEX IF NOT EXISTS acr_reviews_repo_pr ON acr_reviews (repo, pr);
CREATE INDEX IF NOT EXISTS acr_reviews_created ON acr_reviews (created_at);

CREATE TABLE IF NOT EXISTS acr_findings (
  id serial PRIMARY KEY,
  review_id integer NOT NULL REFERENCES acr_reviews(id) ON DELETE CASCADE,
  repo text NOT NULL,
  pr integer NOT NULL,
  fingerprint text NOT NULL,
  file text NOT NULL,
  line integer,
  category text NOT NULL,
  severity text NOT NULL,
  cwe text,
  title text NOT NULL,
  problem text NOT NULL,
  fix text NOT NULL,
  evidence text,
  found_by text,
  verdict text,
  verdict_reason text,
  placement text NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS acr_findings_repo_pr ON acr_findings (repo, pr);
CREATE INDEX IF NOT EXISTS acr_findings_fp ON acr_findings (repo, fingerprint);

CREATE TABLE IF NOT EXISTS acr_dismissals (
  id serial PRIMARY KEY,
  repo text NOT NULL,
  fingerprint text NOT NULL,
  file text NOT NULL,
  category text,
  title text,
  reason text NOT NULL,
  dismissed_by text,
  pr integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS acr_dismissals_repo_fp ON acr_dismissals (repo, fingerprint);

CREATE TABLE IF NOT EXISTS acr_memory (
  id serial PRIMARY KEY,
  repo text NOT NULL,
  kind text NOT NULL,
  text text NOT NULL,
  source text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  pattern text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS acr_memory_repo ON acr_memory (repo);
CREATE UNIQUE INDEX IF NOT EXISTS acr_memory_pattern ON acr_memory (repo, pattern);
`;
