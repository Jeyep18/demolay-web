// Published reports are addressed by a slug of their term label: /transparency?term=2026-term-a.
export const reportSlug = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

// Resolves a report selection against the published slugs (oldest first). No selection means the
// latest report. Older links (?year=2026&term=A) still reach the converted half-year report.
export function selectedReport(
  slugs: readonly string[],
  term?: string,
  year?: string | number,
): string | undefined {
  if (term === undefined && year === undefined) return slugs.at(-1);
  const slug =
    year !== undefined
      ? /^[AB]$/.test(term ?? "") && /^\d{4}$/.test(String(year))
        ? `${year}-term-${term!.toLowerCase()}`
        : undefined
      : term;
  return slug !== undefined && slugs.includes(slug) ? slug : undefined;
}
