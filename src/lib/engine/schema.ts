import { CATEGORIES, SEVERITIES, VERDICTS } from "./contract";
import type { OutputSchema } from "./providers/types";

/**
 * The review contract as JSON Schema, handed to each provider's structured
 * output mode. Kept to what both providers accept: every property required, no
 * extra properties, no length or range keywords. contract.ts stays the real
 * check; this only makes a well-formed answer far more likely.
 */
const str = { type: "string" } as const;

const finding = {
  type: "object",
  additionalProperties: false,
  required: ["severity", "category", "file", "line", "side", "title", "evidence", "problem", "impact", "fix", "cwe", "confidence", "exploitScenario"],
  properties: {
    severity: { type: "string", enum: [...SEVERITIES] },
    category: { type: "string", enum: [...CATEGORIES] },
    file: str,
    line: { type: ["integer", "null"] },
    side: { type: "string", enum: ["new", "old"] },
    title: str,
    evidence: str,
    problem: str,
    impact: str,
    fix: str,
    cwe: { type: ["string", "null"] },
    confidence: { type: ["number", "null"] },
    exploitScenario: { type: ["string", "null"] },
  },
} as const;

export const REVIEW_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "riskLevel", "findings", "filesReviewed", "filesSkipped", "limitations", "recommendedTests", "bloatLines"],
  properties: {
    summary: str,
    riskLevel: { type: "string", enum: ["low", "medium", "high", "critical"] },
    findings: { type: "array", items: finding },
    filesReviewed: { type: "array", items: str },
    filesSkipped: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["file", "reason"], properties: { file: str, reason: str } },
    },
    limitations: { type: "array", items: str },
    recommendedTests: { type: "array", items: str },
    bloatLines: { type: "integer" },
  },
} as const;

export const TRIAGE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["agents", "summary"],
  properties: {
    agents: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["agent", "run", "files", "focus"],
        properties: { agent: str, run: { type: "boolean" }, files: { type: "array", items: str }, focus: str },
      },
    },
    summary: str,
  },
} as const;

export const VERIFY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["verdicts"],
  properties: {
    verdicts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "verdict", "severity", "reason", "duplicateOf"],
        properties: {
          id: { type: "integer" },
          verdict: { type: "string", enum: [...VERDICTS] },
          severity: { type: "string", enum: [...SEVERITIES] },
          reason: str,
          duplicateOf: { type: ["integer", "null"] },
        },
      },
    },
  },
} as const;

export const OUTPUT: Record<"review" | "triage" | "verify", OutputSchema> = {
  review: { name: "code_review", schema: REVIEW_SCHEMA as unknown as Record<string, unknown> },
  triage: { name: "review_triage", schema: TRIAGE_SCHEMA as unknown as Record<string, unknown> },
  verify: { name: "finding_verdicts", schema: VERIFY_SCHEMA as unknown as Record<string, unknown> },
};
