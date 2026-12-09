const STOPWORDS = new Set([
  "de",
  "da",
  "do",
  "das",
  "dos",
  "com",
  "sem",
  "para",
  "por",
  "em",
  "um",
  "uma",
  "kit",
  "pacote",
  "un",
  "und",
  "unid",
  "unidade",
  "unidades",
  "novo",
  "nova",
  "original",
  "cor",
]);

function normalize(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/(\d)\s+(mm|cm|ml|kg|mg|g|m|w|v)\b/g, "$1$2")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function opportunityTerms(value: string) {
  return normalize(value)
    .split(/\s+/)
    .filter((token) => (token.length >= 2 || /^\d$/.test(token)) && !STOPWORDS.has(token))
    .map((token) => {
      if (/\d/.test(token) || token.length < 4) return token;
      if (token.endsWith("ais")) return token.slice(0, -3) + "al";
      if (token.endsWith("s")) return token.slice(0, -1);
      return token;
    });
}

function criticalTokens(value: string) {
  return opportunityTerms(value).filter((token) => /\d/.test(token));
}

export function opportunitySimilarity(query: string, title: string) {
  const queryTokens = [...new Set(opportunityTerms(query))];
  const titleTokens = new Set(opportunityTerms(title));
  const queryCritical = [...new Set(criticalTokens(query))];
  const titleCritical = new Set(criticalTokens(title));

  if (!queryTokens.length) return 0;

  const matches = queryTokens.filter((token) => titleTokens.has(token)).length;
  const coverage = matches / queryTokens.length;

  const criticalCoverage =
    queryCritical.length === 0
      ? 1
      : queryCritical.filter((token) => titleCritical.has(token)).length /
        queryCritical.length;

  const missingCritical = queryCritical.some(
    (token) => !titleCritical.has(token),
  );

  const base = coverage * 0.76 + criticalCoverage * 0.24;
  return Math.max(0, Math.min(1, missingCritical ? base * 0.5 : base));
}

/** Titles are indicative only. All requested product terms, including size/quantity, must be present. */
export function matchesOpportunitySearch(query: string, title: string) {
  const requested = new Set(opportunityTerms(query));
  if (!requested.size) return false;
  const listed = new Set(opportunityTerms(title));
  return [...requested].every((term) => listed.has(term));
}
