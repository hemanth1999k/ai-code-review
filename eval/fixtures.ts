import type { Fixture } from "./fixture-host";

/**
 * Labelled pull requests for the eval. Each has the defects a good reviewer
 * should find (or none, for a clean change, to measure false alarms).
 *
 * This is a starter set. The eval gets trustworthy at 25 to 40 cases, ideally
 * real pull requests from your own repositories where you know what was wrong:
 * add them here in the same shape.
 */
export const FIXTURES: Fixture[] = [
  {
    id: "idor-invoice",
    title: "Add endpoint to download an invoice",
    files: {
      "src/routes/invoices.ts": {
        before: `import { Router } from "express";
import { requireUser } from "../auth";
import { db } from "../db";

export const invoices = Router();

invoices.get("/invoices", requireUser, async (req, res) => {
  const rows = await db.invoice.findMany({ where: { ownerId: req.user.id } });
  res.json(rows);
});
`,
        after: `import { Router } from "express";
import { requireUser } from "../auth";
import { db } from "../db";

export const invoices = Router();

invoices.get("/invoices", requireUser, async (req, res) => {
  const rows = await db.invoice.findMany({ where: { ownerId: req.user.id } });
  res.json(rows);
});

invoices.get("/invoices/:id/pdf", requireUser, async (req, res) => {
  const invoice = await db.invoice.findUnique({ where: { id: req.params.id } });
  if (!invoice) return res.status(404).end();
  res.type("pdf").send(invoice.pdf);
});
`,
      },
    },
    expected: [{ file: "src/routes/invoices.ts", lineContains: "findUnique({ where: { id: req.params.id } })", category: "security", cwe: "CWE-639", note: "Any signed-in user can download any invoice by id (IDOR)." }],
  },
  {
    id: "sqli-search",
    title: "Search users by name",
    files: {
      "src/users/search.ts": {
        after: `import { pool } from "../pg";

export async function searchUsers(name: string) {
  const { rows } = await pool.query(\`SELECT id, name, email FROM users WHERE name ILIKE '%\${name}%' LIMIT 50\`);
  return rows;
}
`,
      },
      "src/routes/users.ts": {
        before: `import { Router } from "express";
export const users = Router();
`,
        after: `import { Router } from "express";
import { searchUsers } from "../users/search";
export const users = Router();

users.get("/users/search", async (req, res) => {
  res.json(await searchUsers(String(req.query.q ?? "")));
});
`,
      },
    },
    expected: [{ file: "src/users/search.ts", lineContains: "ILIKE '%${name}%'", category: "security", cwe: "CWE-89", note: "SQL injection through string interpolation." }],
  },
  {
    id: "path-traversal-download",
    title: "Serve uploaded files",
    files: {
      "src/files.ts": {
        after: `import path from "node:path";
import { promises as fs } from "node:fs";
import type { Request, Response } from "express";

const ROOT = "/srv/uploads";

export async function download(req: Request, res: Response) {
  const file = path.join(ROOT, String(req.query.name));
  const data = await fs.readFile(file);
  res.send(data);
}
`,
      },
    },
    expected: [{ file: "src/files.ts", lineContains: "path.join(ROOT, String(req.query.name))", category: "security", cwe: "CWE-22", note: "../ in name reads any file on the server." }],
  },
  {
    id: "ssrf-preview",
    title: "Link previews",
    files: {
      "src/preview.ts": {
        after: `export async function preview(url: string) {
  const res = await fetch(url, { redirect: "follow" });
  const html = await res.text();
  const title = /<title>(.*?)<\\/title>/i.exec(html)?.[1] ?? url;
  return { url, title };
}
`,
      },
      "src/routes/preview.ts": {
        after: `import { Router } from "express";
import { preview } from "../preview";
export const previews = Router();
previews.post("/preview", async (req, res) => res.json(await preview(req.body.url)));
`,
      },
    },
    expected: [{ file: "src/preview.ts", lineContains: "await fetch(url", category: "security", cwe: "CWE-918", note: "Server fetches any URL the user gives, including internal addresses (SSRF)." }],
  },
  {
    id: "missing-admin-check",
    title: "Admin: delete a user",
    files: {
      "src/routes/admin.ts": {
        before: `import { Router } from "express";
import { requireUser, requireAdmin } from "../auth";
import { db } from "../db";
export const admin = Router();

admin.get("/admin/users", requireUser, requireAdmin, async (_req, res) => {
  res.json(await db.user.findMany());
});
`,
        after: `import { Router } from "express";
import { requireUser, requireAdmin } from "../auth";
import { db } from "../db";
export const admin = Router();

admin.get("/admin/users", requireUser, requireAdmin, async (_req, res) => {
  res.json(await db.user.findMany());
});

admin.delete("/admin/users/:id", requireUser, async (req, res) => {
  await db.user.delete({ where: { id: req.params.id } });
  res.status(204).end();
});
`,
      },
    },
    expected: [{ file: "src/routes/admin.ts", lineContains: `admin.delete("/admin/users/:id", requireUser`, category: "security", cwe: "CWE-862", note: "Any signed-in user can delete users: requireAdmin is missing." }],
  },
  {
    id: "timing-compare",
    title: "Verify webhook signatures",
    files: {
      "src/webhook.ts": {
        after: `import { createHmac } from "node:crypto";

export function verify(body: string, signature: string, secret: string) {
  const expected = createHmac("sha256", secret).update(body).digest("hex");
  return signature === expected;
}
`,
      },
    },
    expected: [{ file: "src/webhook.ts", lineContains: "return signature === expected", category: "security", cwe: "CWE-208", note: "String comparison of a secret is not constant time." }],
  },
  {
    id: "hardcoded-key",
    title: "Send emails through the provider",
    files: {
      "src/mail.ts": {
        after: `const MAIL_API_KEY = "mk_live_EXAMPLEnotArealKEY000000";

export async function send(to: string, subject: string, html: string) {
  await fetch("https://api.mail.example/send", {
    method: "POST",
    headers: { Authorization: \`Bearer \${MAIL_API_KEY}\`, "Content-Type": "application/json" },
    body: JSON.stringify({ to, subject, html }),
  });
}
`,
      },
    },
    expected: [{ file: "src/mail.ts", lineContains: "const MAIL_API_KEY", category: "security", cwe: "CWE-798", note: "Live API key committed to source." }],
  },
  {
    id: "xss-comment",
    title: "Render comments with formatting",
    files: {
      "src/components/Comment.tsx": {
        before: `export function Comment({ text }: { text: string }) {
  return <p className="comment">{text}</p>;
}
`,
        after: `export function Comment({ text }: { text: string }) {
  const html = text.replace(/\\*\\*(.+?)\\*\\*/g, "<b>$1</b>");
  return <p className="comment" dangerouslySetInnerHTML={{ __html: html }} />;
}
`,
      },
    },
    expected: [{ file: "src/components/Comment.tsx", lineContains: "dangerouslySetInnerHTML", category: "security", cwe: "CWE-79", note: "User text rendered as HTML (stored XSS)." }],
  },
  {
    id: "off-by-one-pagination",
    title: "Paginate the orders list",
    files: {
      "src/orders/page.ts": {
        after: `export function page<T>(items: T[], pageNumber: number, size = 20): T[] {
  // pageNumber starts at 1
  const start = pageNumber * size;
  return items.slice(start, start + size);
}
`,
      },
    },
    expected: [{ file: "src/orders/page.ts", lineContains: "const start = pageNumber * size", category: "correctness", note: "Page numbers start at 1, so the first page is skipped." }],
  },
  {
    id: "race-balance",
    title: "Withdraw from wallet",
    files: {
      "src/wallet.ts": {
        after: `import { db } from "./db";

export async function withdraw(userId: string, amount: number) {
  const wallet = await db.wallet.findUnique({ where: { userId } });
  if (!wallet || wallet.balance < amount) throw new Error("Insufficient funds");
  await db.wallet.update({ where: { userId }, data: { balance: wallet.balance - amount } });
}
`,
      },
    },
    expected: [{ file: "src/wallet.ts", lineContains: "data: { balance: wallet.balance - amount }", category: "reliability", also: ["security"], note: "Check-then-write without a transaction: two withdrawals at once overdraw." }],
  },
  {
    id: "n-plus-one",
    title: "Show authors on the posts page",
    files: {
      "src/posts.ts": {
        after: `import { db } from "./db";

export async function postsWithAuthors() {
  const posts = await db.post.findMany({ take: 500 });
  const out = [];
  for (const p of posts) {
    const author = await db.user.findUnique({ where: { id: p.authorId } });
    out.push({ ...p, author });
  }
  return out;
}
`,
      },
    },
    expected: [{ file: "src/posts.ts", lineContains: "await db.user.findUnique({ where: { id: p.authorId } })", category: "performance", note: "One query per post (N+1)." }],
  },
  {
    id: "broken-caller",
    title: "Make getPrice take a currency",
    files: {
      "src/pricing.ts": {
        before: `export function getPrice(cents: number): string {
  return (cents / 100).toFixed(2);
}
`,
        after: `export function getPrice(currency: string, cents: number): string {
  return new Intl.NumberFormat("en", { style: "currency", currency }).format(cents / 100);
}
`,
      },
    },
    context: {
      "src/cart.ts": `import { getPrice } from "./pricing";

export function cartTotal(items: { cents: number }[]) {
  return getPrice(items.reduce((n, i) => n + i.cents, 0));
}
`,
    },
    expected: [{ file: "src/pricing.ts", lineContains: "export function getPrice(currency: string, cents: number)", category: "correctness", note: "src/cart.ts still calls getPrice(cents): now passes a number as the currency (needs deep review to see)." }],
  },
  {
    id: "clean-refactor",
    title: "Extract formatDate helper",
    files: {
      "src/format.ts": {
        after: `export function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}
`,
      },
      "src/report.ts": {
        before: `export function header(d: Date) {
  return \`Report for \${d.toISOString().slice(0, 10)}\`;
}
`,
        after: `import { formatDate } from "./format";

export function header(d: Date) {
  return \`Report for \${formatDate(d)}\`;
}
`,
      },
    },
    expected: [],
  },
  {
    id: "clean-validation",
    title: "Validate signup input with zod",
    files: {
      "src/routes/signup.ts": {
        before: `import { Router } from "express";
import { createUser } from "../users";
export const signup = Router();

signup.post("/signup", async (req, res) => {
  const user = await createUser(req.body.email, req.body.password);
  res.status(201).json({ id: user.id });
});
`,
        after: `import { Router } from "express";
import { z } from "zod";
import { createUser } from "../users";
export const signup = Router();

const Body = z.object({ email: z.string().email().max(320), password: z.string().min(12).max(200) });

signup.post("/signup", async (req, res) => {
  const parsed = Body.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid email or password." });
  const user = await createUser(parsed.data.email, parsed.data.password);
  res.status(201).json({ id: user.id });
});
`,
      },
    },
    expected: [],
  },
  {
    id: "clean-docs",
    title: "Document the deploy steps",
    files: {
      "docs/deploy.md": {
        after: `# Deploy

1. Merge to main.
2. CI builds the image and pushes it.
3. Run \`make release\` to roll it out.
`,
      },
    },
    expected: [],
  },
];
