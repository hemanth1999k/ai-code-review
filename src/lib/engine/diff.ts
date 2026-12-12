/**
 * A unified diff, parsed into files and numbered lines. The model is shown the
 * numbers so it never has to count, and a finding is only ever anchored to a
 * line that this parser says was added or removed.
 */
export type LineKind = "add" | "del" | "ctx";

export interface DiffLine {
  kind: LineKind;
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface DiffFile {
  oldPath: string | null;
  newPath: string | null;
  /** The path to show and to comment on: the new one, or the old one for a deletion. */
  path: string;
  status: "added" | "deleted" | "modified" | "renamed";
  binary: boolean;
  lines: DiffLine[];
  added: number;
  removed: number;
}

const unquote = (p: string) => {
  const s = p.trim();
  if (s.startsWith('"') && s.endsWith('"')) {
    try {
      return JSON.parse(s) as string;
    } catch {
      return s.slice(1, -1);
    }
  }
  return s;
};

const stripPrefix = (p: string) => {
  const s = unquote(p.split("\t")[0]);
  if (s === "/dev/null") return null;
  return s.startsWith("a/") || s.startsWith("b/") ? s.slice(2) : s;
};

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function parseDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = [];
  let cur: DiffFile | null = null;
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;

  const push = () => {
    if (!cur) return;
    cur.path = cur.newPath ?? cur.oldPath ?? "";
    if (cur.oldPath === null && cur.newPath !== null) cur.status = "added";
    else if (cur.newPath === null && cur.oldPath !== null) cur.status = "deleted";
    else if (cur.oldPath !== cur.newPath) cur.status = "renamed";
    if (cur.path) files.push(cur);
  };

  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      push();
      inHunk = false;
      // Fallback paths; the ---/+++ lines below override them when present.
      const m = /^diff --git (?:"?a\/(.+?)"?) (?:"?b\/(.+?)"?)$/.exec(line);
      cur = { oldPath: m?.[1] ?? null, newPath: m?.[2] ?? null, path: "", status: "modified", binary: false, lines: [], added: 0, removed: 0 };
      continue;
    }
    if (!cur) continue;

    if (!inHunk) {
      if (line.startsWith("--- ")) { cur.oldPath = stripPrefix(line.slice(4)); continue; }
      if (line.startsWith("+++ ")) { cur.newPath = stripPrefix(line.slice(4)); continue; }
      if (line.startsWith("new file mode")) { cur.oldPath = null; continue; }
      if (line.startsWith("deleted file mode")) { cur.newPath = null; continue; }
      if (line.startsWith("rename from ")) { cur.oldPath = unquote(line.slice(12)); continue; }
      if (line.startsWith("rename to ")) { cur.newPath = unquote(line.slice(10)); continue; }
      if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) { cur.binary = true; continue; }
    }

    const h = HUNK.exec(line);
    if (h) {
      oldNo = Number(h[1]);
      newNo = Number(h[3]);
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;

    const mark = line[0];
    if (mark === "+") {
      cur.lines.push({ kind: "add", oldLine: null, newLine: newNo++, text: line.slice(1) });
      cur.added += 1;
    } else if (mark === "-") {
      cur.lines.push({ kind: "del", oldLine: oldNo++, newLine: null, text: line.slice(1) });
      cur.removed += 1;
    } else if (mark === " ") {
      cur.lines.push({ kind: "ctx", oldLine: oldNo++, newLine: newNo++, text: line.slice(1) });
    } else if (mark === "\\") {
      // "\ No newline at end of file": belongs to the line before, not a line itself.
    } else if (line === "") {
      // A blank line between files, or a trailing newline.
    } else {
      inHunk = false;
    }
  }
  push();
  return files;
}

/** The diff as the model sees it: "N42 + text" for a new line, "O40 - text" for a removed one. */
export function renderNumbered(file: DiffFile): string {
  const out: string[] = [];
  let lastOld = 0;
  let lastNew = 0;
  for (const l of file.lines) {
    const gap = (l.oldLine !== null && lastOld && l.oldLine > lastOld + 1) || (l.newLine !== null && lastNew && l.newLine > lastNew + 1);
    if (gap && l.kind === "ctx") out.push("...");
    if (l.kind === "add") out.push(`N${l.newLine} + ${l.text}`);
    else if (l.kind === "del") out.push(`O${l.oldLine} - ${l.text}`);
    else out.push(`N${l.newLine}   ${l.text}`);
    if (l.oldLine !== null) lastOld = l.oldLine;
    if (l.newLine !== null) lastNew = l.newLine;
  }
  return out.join("\n");
}

export interface DiffTotals {
  files: number;
  added: number;
  removed: number;
}

export const totals = (files: DiffFile[]): DiffTotals => ({
  files: files.length,
  added: files.reduce((n, f) => n + f.added, 0),
  removed: files.reduce((n, f) => n + f.removed, 0),
});
