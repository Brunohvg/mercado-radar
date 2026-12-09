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

// The Brazilian listings use these two names for the same product family.
const waxedThread = /\b(?:linhas?\s+enceradas?|fios?\s+encerados?)\b/g;

export function opportunityTitleHints(value: string) {
  const original = value.split(/\s+/).filter(word => opportunityTerms(word).length);
  // SQL only selects candidates. The full phrase and all critical tokens are
  // checked afterwards; the shared stem alone never admits another product.
  if (normalize(value).replace(waxedThread, "linhaencerada") !== normalize(value))
    original.push("encerad");
  return [...new Set(original)];
}

export function opportunityTerms(value: string) {
  return normalize(value).replace(waxedThread, "linhaencerada")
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
  if (opportunityTerms(query).includes("linhaencerada") && !opportunityTerms(title).includes("linhaencerada")) {
    // A ficha pode separar o nome do acabamento: "Linhas para sapatos ... encerada".
    // Keep the two words as evidence, never match on the finish alone.
    const raw = normalize(title);
    if (/\blinhas?\b/.test(raw) && /\benceradas?\b/.test(raw)) title += " linha encerada";
    else if (/\bfios?\b/.test(raw) && /\bencerados?\b/.test(raw)) title += " fio encerado";
  }
  const requested = new Set(opportunityTerms(query));
  if (!requested.size) return false;
  const listed = new Set(opportunityTerms(title));
  return [...requested].every((term) => listed.has(term));
}
