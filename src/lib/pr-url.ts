import type { PullRef } from "./hosts/types";

const NAME = "[A-Za-z0-9][A-Za-z0-9._-]*";

/**
 * Reads a pull request link from Bitbucket Cloud or GitHub. Only those two
 * hosts are accepted, over https, so a pasted link can never point a token
 * somewhere else.
 */
export function parsePullRequestUrl(input: string): PullRef | null {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const shape =
    u.hostname === "bitbucket.org" ? { host: "bitbucket" as const, re: new RegExp(`^/(${NAME})/(${NAME})/pull-requests/(\\d+)(?:/.*)?$`) }
    : u.hostname === "github.com" ? { host: "github" as const, re: new RegExp(`^/(${NAME})/(${NAME})/pull/(\\d+)(?:/.*)?$`) }
    : null;
  if (!shape) return null;
  const m = shape.re.exec(u.pathname);
  if (!m) return null;
  const number = Number(m[3]);
  return Number.isSafeInteger(number) && number > 0 ? { host: shape.host, owner: m[1], repo: m[2], number } : null;
}
