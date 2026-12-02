// Junta anúncios do mesmo produto para as listas não ficarem repetidas:
// cores do mesmo item (Ilhós Dourado, Rosa, Prata), tamanhos de kit (Kit 100, 200, 300),
// o mesmo produto de catálogo e anúncios repetidos com o mesmo título.
// Puro e conservador: só agrupa o que é claramente o mesmo produto; na dúvida, fica solto.

import { familyTokens } from "@/lib/cost-family";

export type GroupInput = {
  mlItemId: string;
  title: string;
  catalogProductId?: string | null;
  userProductId?: string | null;
};

export type GroupMember<T> = {
  item: T;
  /** O que diferencia este anúncio dos outros do grupo ("Dourado", "Kit 200"). */
  variant: string;
  /** Mesmo título de outro anúncio do grupo: provável anúncio repetido. */
  repeated: boolean;
};

export type ListingGroup<T> = {
  key: string;
  /** Nome do produto sem a parte que muda entre os anúncios. */
  name: string;
  members: GroupMember<T>[];
  repeatedCount: number;
};

const strip = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const wordKey = (w: string) => strip(w).replace(/[^a-z0-9]/g, "");
const titleKey = (t: string) => strip(t).replace(/[^a-z0-9]+/g, " ").trim();
const PACK_WORDS = new Set(["kit", "kits", "pacote", "jogo", "lote", "conjunto", "caixa", "cx", "pct"]);
const TAIL = new Set(["e", "com", "de", "da", "do", "em", "c", "kit", "para", ""]);

/** "no54" e "nº 54" viram "54", para o mesmo item não parecer outro. */
function tokens(title: string) {
  const out = new Set<string>();
  for (const t of familyTokens(title)) out.add(t.replace(/^n[o]?(\d)/, "$1"));
  return out;
}

function similarity(a: Set<string>, b: Set<string>) {
  let inter = 0;
  for (const w of a) if (b.has(w)) inter += 1;
  const union = a.size + b.size - inter;
  return union ? inter / union : 0;
}

/**
 * Agrupa os anúncios. A ordem dos grupos segue a do primeiro anúncio de cada grupo
 * na lista recebida, e a ordem dentro do grupo segue a lista também.
 */
export function groupListings<T extends GroupInput>(items: T[], minSimilarity = 0.75): ListingGroup<T>[] {
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const join = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  const toks = items.map((i) => tokens(i.title));
  const keys = items.map((i) => titleKey(i.title));
  for (let a = 0; a < items.length; a += 1) {
    for (let b = a + 1; b < items.length; b += 1) {
      const A = items[a];
      const B = items[b];
      const sameProduct =
        (A.catalogProductId && A.catalogProductId === B.catalogProductId) ||
        (A.userProductId && A.userProductId === B.userProductId);
      const close = toks[a].size >= 3 && toks[b].size >= 3 && similarity(toks[a], toks[b]) >= minSimilarity;
      if (sameProduct || keys[a] === keys[b] || close) join(a, b);
    }
  }

  const byRoot = new Map<number, number[]>();
  items.forEach((_, i) => {
    const r = find(i);
    byRoot.set(r, [...(byRoot.get(r) ?? []), i]);
  });

  return [...byRoot.values()].map((idx) => {
    const members = idx.map((i) => items[i]);
    if (members.length === 1)
      return { key: members[0].mlItemId, name: members[0].title, members: [{ item: members[0], variant: "", repeated: false }], repeatedCount: 0 };

    const wordsOf = members.map((m) => m.title.split(/\s+/).filter(Boolean));
    const common = new Set(wordsOf[0].map(wordKey));
    for (const words of wordsOf.slice(1)) {
      const set = new Set(words.map(wordKey));
      for (const k of [...common]) if (!set.has(k)) common.delete(k);
    }
    const keep = (words: string[]) =>
      words.map((w, i) => {
        const k = wordKey(w);
        // "Kit" seguido de um número que muda vai junto com o número para a variação.
        if (PACK_WORDS.has(k) && i + 1 < words.length && /^\d/.test(wordKey(words[i + 1])) && !common.has(wordKey(words[i + 1]))) return false;
        return k !== "" && common.has(k);
      });

    const firstFlags = keep(wordsOf[0]);
    const nameWords = wordsOf[0].filter((_, i) => firstFlags[i]);
    while (nameWords.length && TAIL.has(wordKey(nameWords[nameWords.length - 1]))) nameWords.pop();
    const name = nameWords.join(" ") || members[0].title;

    const seen = new Map<string, number>();
    keys.forEach((k, i) => idx.includes(i) && seen.set(k, (seen.get(k) ?? 0) + 1));
    const out = members.map((m, j) => {
      const words = wordsOf[j];
      const flags = keep(words);
      const variant = words
        .filter((w, i) => !flags[i] && wordKey(w) !== "")
        .filter((w, i, arr) => arr.findIndex((x) => wordKey(x) === wordKey(w)) === i)
        .join(" ");
      return { item: m, variant: variant.charAt(0).toLocaleUpperCase("pt-BR") + variant.slice(1), repeated: (seen.get(titleKey(m.title)) ?? 0) > 1 };
    });
    return { key: members[0].mlItemId, name, members: out, repeatedCount: out.filter((m) => m.repeated).length };
  });
}
