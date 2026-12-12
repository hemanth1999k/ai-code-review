/**
 * Strips things that look like secrets before any text leaves for a model.
 * Best effort, not a guarantee: it catches the well-known shapes. Every
 * replacement stays on its own line, so line numbers still match the diff.
 */
const MARK = "[REDACTED]";

const TOKEN_SHAPES: RegExp[] = [
  /\bAKIA[0-9A-Z]{16}\b/g,                                   // AWS access key id
  /\bAIza[0-9A-Za-z_-]{35,}/g,                              // Google API key
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g,               // OpenAI / Anthropic style
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g,                         // GitHub tokens
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,                       // Slack tokens
  /\b(?:sk|rk|pk|mk|whsec)_(?:live|test)_[A-Za-z0-9]{16,}\b/g, // Stripe-style live/test keys
  /\bATATT[A-Za-z0-9_=-]{20,}\b/g,                           // Atlassian API tokens
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, // JWT
];

/** scheme://user:password@host  ->  scheme://user:[REDACTED]@host */
const URL_CREDS = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):([^\s@/]{3,})@/gi;

/** name = "literal" or name: 'literal', where the name says it is a secret. */
const QUOTED_ASSIGN = /((?:pass(?:word|wd)?|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|auth)[A-Za-z0-9_]*["']?\s*[:=]\s*)(["'])([^"'\n]{8,})\2/gi;

/** KEY=value in an env-style line, where KEY says it is a secret. */
const ENV_ASSIGN = /^(\s*(?:export\s+)?[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|ACCESS_KEY|PRIVATE_KEY|DATABASE_URL)[A-Z0-9_]*\s*=\s*)(\S{6,})\s*$/;

const KEY_BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const KEY_END = /-----END [A-Z ]*PRIVATE KEY-----/;

/** A value that is plainly a lookup or a placeholder, not a secret itself. */
const harmless = (v: string) => /process\.env|os\.environ|getenv|\$\{|<[^>]+>|^(your|changeme|example|placeholder|xxx+|todo|none|null|undefined)/i.test(v);

export function redact(input: string): { text: string; count: number } {
  let count = 0;
  let inKey = false;
  const lines = input.split("\n").map((line) => {
    if (inKey) {
      if (KEY_END.test(line)) inKey = false;
      count += 1;
      return MARK;
    }
    if (KEY_BEGIN.test(line)) {
      inKey = !KEY_END.test(line);
      count += 1;
      return MARK;
    }
    let out = line;
    for (const re of TOKEN_SHAPES) out = out.replace(re, () => { count += 1; return MARK; });
    out = out.replace(URL_CREDS, (_m, pre: string) => { count += 1; return `${pre}:${MARK}@`; });
    out = out.replace(QUOTED_ASSIGN, (m, pre: string, q: string, value: string) => {
      if (harmless(value) || value.includes(MARK)) return m;
      count += 1;
      return `${pre}${q}${MARK}${q}`;
    });
    const env = ENV_ASSIGN.exec(out);
    if (env && !harmless(env[2]) && !env[2].includes(MARK)) {
      count += 1;
      out = `${env[1]}${MARK}`;
    }
    return out;
  });
  return { text: lines.join("\n"), count };
}
