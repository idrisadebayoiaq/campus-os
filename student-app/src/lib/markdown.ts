// A small markdown reader for the AI tutor's replies: headings, quotes, lists, tables,
// fenced diagrams (flow / mindmap) and code. Kept dependency-free on purpose.

export type ListItem = { text: string; depth: number; ordered: boolean; n?: string };

export type Block =
  | { t: "h"; level: number; text: string }
  | { t: "p"; text: string }
  | { t: "quote"; text: string }
  | { t: "ul"; items: ListItem[] }
  | { t: "ol"; items: ListItem[] }
  | { t: "table"; head: string[]; rows: string[][]; align: ("left" | "center" | "right")[] }
  | { t: "code"; lang: string; text: string }
  | { t: "hr" };

const FENCE = /^\s*```\s*([\w-]*)\s*$/;
const HEADING = /^\s{0,3}(#{1,4})\s+(.*?)\s*#*\s*$/;
const HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s*>\s?(.*)$/;
const BULLET = /^(\s*)[-*•]\s+(.*)$/;
const ORDERED = /^(\s*)(\d{1,2})[.)]\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function splitRow(line: string) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s
    .replace(/\\\|/g, "\u0000")
    .split("|")
    .map((c) => c.replace(/\u0000/g, "|").trim());
}

function isTableStart(lines: string[], i: number) {
  return lines[i].includes("|") && i + 1 < lines.length && lines[i + 1].includes("-") && TABLE_SEP.test(lines[i + 1]);
}

const indentOf = (line: string) => (line.match(/^\s*/)?.[0] ?? "").replace(/\t/g, "    ").length;

/** Nesting below the list's first item: 2-4 extra spaces is one level, more is two. */
const depthOf = (indent: number, base: number) => (indent - base <= 1 ? 0 : indent - base <= 4 ? 1 : 2);

function listMatch(line: string) {
  const o = line.match(ORDERED);
  if (o) return { indent: indentOf(line), ordered: true, n: o[2], text: o[3] };
  const b = line.match(BULLET);
  if (b) return { indent: indentOf(line), ordered: false, n: undefined, text: b[2] };
  return null;
}

/** After a blank line, does this line still belong to the list (next step, sub-point or indented text)? */
function continuesList(line: string, ordered: boolean, base: number) {
  const m = listMatch(line);
  if (m) return depthOf(m.indent, base) > 0 || m.ordered === ordered;
  return indentOf(line) - base >= 2 && !FENCE.test(line) && !HEADING.test(line);
}

function startsBlock(lines: string[], i: number) {
  const l = lines[i];
  return (
    FENCE.test(l) || HEADING.test(l) || HR.test(l) || QUOTE.test(l) || BULLET.test(l) || ORDERED.test(l) || isTableStart(lines, i)
  );
}

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r/g, "").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = line.match(FENCE);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) body.push(lines[i++]);
      i++; // closing fence
      blocks.push({ t: "code", lang: fence[1].toLowerCase(), text: body.join("\n").replace(/\s+$/, "") });
      continue;
    }

    if (isTableStart(lines, i)) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map((c) => {
        const l = c.startsWith(":");
        const r = c.endsWith(":");
        return (l && r ? "center" : r ? "right" : "left") as "left" | "center" | "right";
      });
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        const cells = splitRow(lines[i++]);
        while (cells.length < head.length) cells.push("");
        rows.push(cells.slice(0, head.length));
      }
      blocks.push({ t: "table", head, rows, align });
      continue;
    }

    const h = line.match(HEADING);
    if (h) {
      blocks.push({ t: "h", level: h[1].length, text: h[2] });
      i++;
      continue;
    }

    if (HR.test(line)) {
      blocks.push({ t: "hr" });
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) quoted.push(lines[i++].match(QUOTE)![1]);
      blocks.push({ t: "quote", text: quoted.join("\n").trim() });
      continue;
    }

    const first = listMatch(line);
    if (first) {
      // One list block holds the top-level items (all numbered or all bullets) and their sub-points,
      // even when the writer leaves blank lines between steps.
      const { ordered, indent: base } = first;
      const items: ListItem[] = [];
      while (i < lines.length) {
        const cur = lines[i];
        if (!cur.trim()) {
          let j = i + 1;
          while (j < lines.length && !lines[j].trim()) j++;
          if (j < lines.length && items.length && continuesList(lines[j], ordered, base)) {
            i = j;
            continue;
          }
          break;
        }
        const m = listMatch(cur);
        if (m) {
          const depth = depthOf(m.indent, base);
          if (depth === 0 && m.ordered !== ordered) break;
          items.push({ text: m.text, depth, ordered: m.ordered, n: m.n });
        } else if (items.length && indentOf(cur) - base >= 2 && !FENCE.test(cur) && !HEADING.test(cur)) {
          items[items.length - 1].text += `\n${cur.trim()}`; // wrapped or extra line of the item above
        } else {
          break;
        }
        i++;
      }
      blocks.push({ t: ordered ? "ol" : "ul", items });
      continue;
    }

    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) para.push(lines[i++].trim());
    blocks.push({ t: "p", text: para.join("\n") });
  }
  return blocks;
}

export type Span = { text: string; bold?: boolean; italic?: boolean; code?: boolean; strike?: boolean };

const INLINE_SOURCE = /\*\*(.+?)\*\*|__(.+?)__|`([^`\n]+)`|~~(.+?)~~|\*(\S(?:[^*\n]*?\S)?)\*|\[([^\]\n]+)\]\([^)\s]+\)/.source;

export function parseInline(text: string, base: Omit<Span, "text"> = {}): Span[] {
  const out: Span[] = [];
  let last = 0;
  // A fresh regex per call: the recursion below would otherwise reset a shared lastIndex and loop forever.
  const inline = new RegExp(INLINE_SOURCE, "g");
  let m: RegExpExecArray | null;
  while ((m = inline.exec(text))) {
    if (m[0].length === 0) {
      inline.lastIndex++;
      continue;
    }
    if (m.index > last) out.push({ text: text.slice(last, m.index), ...base });
    if (m[1] !== undefined || m[2] !== undefined) out.push(...parseInline(m[1] ?? m[2], { ...base, bold: true }));
    else if (m[3] !== undefined) out.push({ text: m[3], ...base, code: true });
    else if (m[4] !== undefined) out.push(...parseInline(m[4], { ...base, strike: true }));
    else if (m[5] !== undefined) out.push(...parseInline(m[5], { ...base, italic: true }));
    else if (m[6] !== undefined) out.push(...parseInline(m[6], base));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), ...base });
  return out;
}

const CODE_LANGS = /^(js|jsx|ts|tsx|javascript|typescript|python|py|java|c|cpp|c\+\+|cs|csharp|go|rust|php|ruby|kotlin|swift|sql|html|css|bash|sh|shell|json|xml|yaml|r|matlab|dart|vb|pascal|fortran)$/;

/** A fenced block written as prose (an example letter, a news lead) rather than code or maths. */
export function isProse(lang: string, text: string) {
  if (CODE_LANGS.test(lang)) return false;
  const lines = text.split("\n").filter((l) => l.trim());
  if (!lines.length) return false;
  const words = lines.reduce((n, l) => n + l.trim().split(/\s+/).length, 0) / lines.length;
  const symbols = (text.match(/[{}();=<>[\]^\\/_|]/g) ?? []).length / Math.max(1, text.length);
  return words >= 4 && symbols < 0.02;
}

export type Callout = { label: string; kind: "remember" | "definition" | "tip" | "warning" | "formula" | "example" | "note"; body: string };

/** "> **Remember:** ..." style quotes: the bold label and the text after it. */
export function calloutOf(text: string): Callout | null {
  const m = text.match(/^\s*\*\*([^*\n]{2,32}?)\s*:?\s*\*\*\s*:?\s*([\s\S]*)$/);
  if (!m) return null;
  const label = m[1].replace(/:$/, "").trim();
  const l = label.toLowerCase();
  const kind: Callout["kind"] = /remember|key|takeaway|important|summary/.test(l)
    ? "remember"
    : /defin|meaning|term/.test(l)
      ? "definition"
      : /tip|hint|trick|memory|mnemonic/.test(l)
        ? "tip"
        : /warn|caution|mistake|avoid|trap|careful/.test(l)
          ? "warning"
          : /formula|rule|law|equation|theorem/.test(l)
            ? "formula"
            : /example|e\.g/.test(l)
              ? "example"
              : "note";
  return { label, kind, body: m[2].trim() };
}

/** Drops a first line that only repeats the title shown above the text. */
export function stripLeadingTitle(source: string, title: string) {
  const norm = (s: string) => s.replace(/[#*_`>"'“”‘’.:!?]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  const want = norm(title);
  if (!want) return source;
  const lines = source.replace(/\r/g, "").split("\n");
  const firstIdx = lines.findIndex((l) => l.trim());
  if (firstIdx >= 0 && norm(lines[firstIdx]) === want) lines.splice(firstIdx, 1);
  return lines.join("\n").replace(/^\s+/, "");
}

/** Plain text of a reply, for inbox previews and read-aloud. */
export function stripMarkdown(source: string) {
  return parseBlocks(source)
    .map((b) => {
      switch (b.t) {
        case "h":
        case "p":
        case "quote":
          return parseInline(b.text).map((s) => s.text).join("");
        case "ul":
        case "ol":
          return b.items.map((it, k) => `${b.t === "ol" ? `${it.n ?? k + 1}.` : "•"} ${parseInline(it.text).map((s) => s.text).join("")}`).join("\n");
        case "table":
          return [b.head, ...b.rows].map((r) => r.map((c) => parseInline(c).map((s) => s.text).join("")).join(", ")).join(". ");
        case "code":
          return b.lang === "flow" || b.lang === "diagram" || b.lang === "mindmap" ? b.text.replace(/\s*(->|→|=>)\s*/g, ", then ") : b.text;
        default:
          return "";
      }
    })
    .filter(Boolean)
    .join("\n\n");
}
