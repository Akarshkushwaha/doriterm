/**
 * The rows of a core's repaint as the lines its history read gives (#5540). A core without ordered size control ends each
 * row of a wrapped line with a line break, so the grid that took the repaint holds them as lines of their own, and no
 * wrapped line of it is found in the read. A line of `read` that the rows spell out, one after the other, is that line
 * again; the last row may end inside it. Rows that are lines of their own in the read, one under the other, stay as they
 * are.
 */
export function joinedRows(rows: readonly string[], read: readonly string[]): readonly string[] {
  const lines: string[] = [];
  for (let at = 0; at < rows.length;) {
    const row = rows[at] ?? "";
    const joined = row === "" || apart(row, rows[at + 1], read) ? null : spelled(rows, at, read);
    lines.push(joined?.line ?? row);
    at += joined?.rows ?? 1;
  }
  return lines;
}

const apart = (row: string, next: string | undefined, read: readonly string[]): boolean =>
  next === undefined || read.some((line, at) => line === row && (read[at + 1] ?? "").startsWith(next));

/**
 * The line of `read` that the rows from `at` on spell out, and how many of them it takes: two at least. The first row of
 * all may be inside its line, which then begins above the screen.
 */
function spelled(rows: readonly string[], at: number, read: readonly string[]): { line: string; rows: number } | null {
  const first = rows[at] ?? "";
  for (const line of read) {
    const start = at === 0 ? line.indexOf(first) : line.startsWith(first) ? 0 : -1;
    if (start === -1) continue;
    let end = start + first.length;
    let next = at + 1;
    for (; next < rows.length && end < line.length; next += 1) {
      const row = rows[next] ?? "";
      const from = row === "" ? -1 : line.indexOf(row, end);
      // The blanks at a row's end are trimmed: only those may stand between two rows.
      if (from === -1 || line.slice(end, from).trim() !== "") break;
      end = from + row.length;
    }
    if (next > at + 1 && (end === line.length || next === rows.length))
      return { line: line.slice(start, end), rows: next - at };
  }
  return null;
}
