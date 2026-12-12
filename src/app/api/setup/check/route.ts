import { z } from "zod";

import { parseRepos } from "@/lib/config";
import { setupAccess } from "@/lib/setup/access";
import { checkAnthropic, checkBitbucket, checkCompat, checkGemini, checkGithub, checkOpenai } from "@/lib/setup/checks";

/**
 * Tries a token or key before it is saved. The secret in the body is used for
 * one request to the named service and is not kept. With no token in the body
 * the one already saved is tried, so a saved setting can be re-checked.
 */
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const Body = z.object({
  kind: z.enum(["github", "bitbucket", "anthropic", "openai", "gemini", "compat"]),
  baseUrl: z.string().max(500).optional(),
  secret: z.string().max(4000).optional(),
  repos: z.string().max(4000).optional(),
  model: z.string().max(100).optional(),
});

export async function POST(req: Request) {
  const access = await setupAccess();
  if (!access.ok) return json({ error: access.status === 401 ? "You're signed out." : "Not found." }, access.status);

  let input: z.infer<typeof Body>;
  try {
    input = Body.parse(await req.json());
  } catch {
    return json({ error: "Expected { kind, secret }." }, 400);
  }
  const saved: Record<string, string | undefined> = {
    github: process.env.GITHUB_TOKEN, bitbucket: process.env.BITBUCKET_TOKEN, anthropic: process.env.ANTHROPIC_API_KEY, openai: process.env.OPENAI_API_KEY,
    gemini: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY, compat: process.env.COMPAT_API_KEY,
  };
  const secret = input.secret?.trim() || saved[input.kind];
  if (input.kind === "compat") {
    const base = input.baseUrl?.trim() || process.env.COMPAT_BASE_URL?.trim();
    if (!base) return json({ error: "Give the endpoint's base URL first." }, 400);
    return json(await checkCompat(base, secret, input.model?.trim() || process.env.COMPAT_MODEL?.trim() || ""));
  }
  if (!secret) return json({ error: "Paste the token or key first." }, 400);
  const repos = parseRepos(input.repos ?? process.env.REVIEW_REPOS);

  switch (input.kind) {
    case "github": return json(await checkGithub(secret, repos));
    case "bitbucket": return json(await checkBitbucket(secret, repos));
    case "anthropic": return json(await checkAnthropic(secret, input.model?.trim() || process.env.ANTHROPIC_MODEL?.trim() || "claude-opus-5-5"));
    case "openai": return json(await checkOpenai(secret, input.model?.trim() || process.env.OPENAI_MODEL?.trim() || "gpt-5.5"));
    case "gemini": return json(await checkGemini(secret, input.model?.trim() || process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash"));
  }
}
