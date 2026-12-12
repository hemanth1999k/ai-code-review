import { Fragment, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * Renders the reviewer's comment text the way the code host would: headings,
 * bold, italics, inline code, lists, tables and rules. Built from React
 * elements only, never raw HTML, so model text can never inject markup: an
 * HTML tag in a finding shows up as text.
 */
function inline(text: string, key = 0): ReactNode[] {
  const out: ReactNode[] = [];
  // Code first (its contents are literal), then bold, then italics.
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(_[^_\s][^_]*[^_\s]_|_[^_\s]_)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const k = `${key}-${i++}`;
    if (m[1]) out.push(<code key={k} className="font-mono text-[0.92em] px-1 py-px rounded bg-surface-2 border border-line">{tok.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={k} className="font-semibold text-ink">{inline(tok.slice(2, -2), i)}</strong>);
    else out.push(<em key={k} className="text-ink-2">{inline(tok.slice(1, -1), i)}</em>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const cells = (row: string) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

export function Markdown({ text, className }: { text: string; className?: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push(<p key={i} className="text-[1.08em] font-semibold text-ink mt-1">{inline(heading[2], i)}</p>);
      i += 1;
      continue;
    }
    if (/^\s*---+\s*$/.test(line)) {
      blocks.push(<hr key={i} className="border-line" />);
      i += 1;
      continue;
    }
    if (line.trim().startsWith('|')) {
      const rows: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(lines[i++]);
      const body = rows.filter((r) => !/^\s*\|?\s*:?-{2,}/.test(r.replace(/\|/g, ' |').trim()) && !/^\|[\s:|-]+\|$/.test(r.trim()));
      const [head, ...rest] = body;
      blocks.push(
        <div key={i} className="overflow-x-auto">
          <table className="text-[0.95em] border-collapse">
            <thead>
              <tr>{cells(head ?? '').map((c, j) => <th key={j} className="text-left font-medium text-ink-2 px-2.5 py-1 border-b border-line">{inline(c, j)}</th>)}</tr>
            </thead>
            <tbody>
              {rest.map((r, ri) => (
                <tr key={ri}>{cells(r).map((c, j) => <td key={j} className="px-2.5 py-1 border-b border-line align-top">{inline(c, ri * 100 + j)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s+/, ''));
      blocks.push(
        <ul key={i} className="list-disc pl-5 grid gap-1">
          {items.map((it, j) => <li key={j}>{inline(it, j)}</li>)}
        </ul>,
      );
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*[-*]\s+|\s*\||\s*---+\s*$)/.test(lines[i])) para.push(lines[i++]);
    blocks.push(<p key={i}>{para.map((p, j) => <Fragment key={j}>{j > 0 && ' '}{inline(p, j)}</Fragment>)}</p>);
  }
  return <div className={cn('grid gap-2.5 leading-relaxed break-words', className)}>{blocks}</div>;
}
