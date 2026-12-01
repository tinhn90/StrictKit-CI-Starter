export interface FormatIssue {
  code: string;
  message: string;
  severity: "error" | "warning" | "info" | string;
  location?: {
    line?: number;
    column?: number;
  };
}

export type OutputFormat = "text" | "github";

export function formatIssues(
  format: OutputFormat,
  file: string,
  valid: boolean,
  errors: readonly FormatIssue[],
  warnings: readonly FormatIssue[],
): string {
  if (format === "github") {
    return [...errors, ...warnings]
      .map((issue) => annotation(file, issue))
      .join("");
  }
  const lines: string[] = [];
  lines.push(`${valid ? "PASS" : "FAIL"}  ${file}`);
  for (const issue of [...errors, ...warnings]) {
    lines.push(`  ${issue.code}: ${issue.message}${locationSuffix(issue)}`);
  }
  return lines.map((line) => `${line}\n`).join("");
}

function annotation(file: string, issue: FormatIssue): string {
  const kind = issue.severity === "error" ? "error" : "warning";
  const loc = locationParams(issue);
  return `::${kind} file=${file}${loc}::${issue.code} ${issue.message}\n`;
}

function locationParams(issue: FormatIssue): string {
  const line = issue.location?.line;
  const column = issue.location?.column;
  if (line === undefined) return "";
  return column === undefined ? `,line=${line}` : `,line=${line},col=${column}`;
}

function locationSuffix(issue: FormatIssue): string {
  const line = issue.location?.line;
  const column = issue.location?.column;
  if (line === undefined) return "";
  if (column === undefined) return ` (line ${line})`;
  return ` (line ${line}, column ${column})`;
}
