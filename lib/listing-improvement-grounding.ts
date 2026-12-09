type RecordValue = Record<string, unknown>;
const record = (v: unknown) => v && typeof v === "object" && !Array.isArray(v) ? v as RecordValue : null;
const INFO: Record<string, string> = {
  BRAND: "Marca", MODEL: "Modelo", MATERIAL: "Material", MAIN_MATERIAL: "Material principal", COLOR: "Cor",
  LENGTH: "Comprimento", WIDTH: "Largura", HEIGHT: "Altura", DIAMETER: "Diâmetro", THICKNESS: "Espessura",
  SIZE: "Tamanho", COMPOSITION: "Composição", UNITS_PER_PACK: "Unidades por pacote",
};
const CONTACT = /https?:\/\/|www\.|[^\s@]+@[a-z\d.-]+\.[a-z]{2,}|\b(?:whatsapp|telegram|cpf|cnpj|bearer|senha|api[_ -]?key|token)\b|(?:\+?55[ .-]*)?(?:\(\d{2}\)[ .-]*|\d{2}[ .-]+)?\d{4,5}[-\s]\d{4}\b|\b(?:app_usr-|test-)[a-z\d_-]{10,}/iu;
const clean = (value: unknown) => typeof value === "string" ? value.replace(/<[^>]*>/g, "").replace(/\r\n?/g, "\n").trim() : "";
const publicText = (value: string) => value.split("\n").filter(line => !CONTACT.test(line)).join("\n").trim();
const normalized = (value: string) => value.normalize("NFC").toLocaleLowerCase("pt-BR").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const contains = (all: string, value: string) => (" " + normalized(all) + " ").includes(" " + normalized(value) + " ");
function paragraphs(text: string) {
  return text.split(/\n\n+/).map(block => {
    if (block.length < 450 || block.includes("\n")) return block;
    const segments = block.split(/(?<=[.!?])\s+(?=\p{Lu})/u);
    const result: string[] = [];
    let current = "";
    for (const sentence of segments) {
      if (current.length > 220) { result.push(current); current = ""; }
      current += (current ? " " : "") + sentence;
    }
    if (current) result.push(current);
    return result.join("\n\n");
  }).join("\n\n");
}
const TITLE_IDS = new Set(["BRAND", "MODEL", "MATERIAL", "MAIN_MATERIAL", "COLOR"]);

export function officialListingContext(raw: unknown, id: string, sellerId: string, description: string | null) {
  const item = record(raw);
  if (item?.id !== id || String(item.seller_id ?? "") !== sellerId) return null;
  const originalTitle = clean(item.title).replace(/\s+/g, " ");
  const title = publicText(originalTitle);
  if (title.length < 3 || title.length > 180) return null;
  const rawDescription = clean(description);
  const descriptionTooLong = rawDescription.length > 3800;
  const text = descriptionTooLong ? "" : publicText(rawDescription);
  const facts = new Map<string, { id: string; label: string; value: string }>();
  for (const candidate of Array.isArray(item.attributes) ? item.attributes : []) {
    const a = record(candidate);
    const id = typeof a?.id === "string" ? a.id : "";
    if (!a || !Object.hasOwn(INFO, id) || facts.has(id) || a.value_id === "-1") continue;
    const values = Array.isArray(a.values) ? a.values : [];
    const first = record(values[0]);
    if (values.length > 1 || first?.id === "-1") continue;
    const struct = record(a.value_struct ?? first?.struct);
    const measurement = typeof struct?.number === "number" && Number.isFinite(struct.number) && struct.number > 0 &&
      typeof struct.unit === "string" && /^\p{L}{1,12}$/u.test(struct.unit) ? struct.number + " " + struct.unit : "";
    const value = (clean(a.value_name) || clean(first?.name) || measurement).replace(/\s+/g, " ");
    if (!value || value.length > 150 || CONTACT.test(value) || /^(?:não se aplica|não informado|n\/?a|[-.]+)$/i.test(value)) continue;
    facts.set(id, { id, label: INFO[id], value });
  }
  return {
    title, description: text, facts: [...facts.values()],
    categoryId: typeof item.category_id === "string" && /^MLB\d+$/.test(item.category_id) ? item.category_id : null,
    descriptionStatus: description === null ? "UNAVAILABLE" : rawDescription ? "READ" : "EMPTY",
    descriptionTooLong,
    contentRemoved: rawDescription !== text && !descriptionTooLong,
    canAddToTitle: originalTitle === title,
  };
}
export type ListingContext = NonNullable<ReturnType<typeof officialListingContext>>;

export function composeListingImprovement(input: ListingContext, plan: { titleAttributeIds: string[]; descriptionAttributeIds: string[] }) {
  const getFacts = (ids: string[]) => [...new Set(ids)].flatMap(id => input.facts.filter(f => id === f.id));
  let title = input.title;
  for (const fact of getFacts(plan.titleAttributeIds)) {
    if (input.canAddToTitle && TITLE_IDS.has(fact.id) && /\p{L}/u.test(fact.value) && !/^genéric[ao]$/iu.test(fact.value) &&
        !contains(title, fact.value) && title.length + 1 + fact.value.length <= 60) title += " " + fact.value;
  }
  const notes: string[] = [];
  let description = "";
  if (input.descriptionStatus === "UNAVAILABLE") notes.push("A descrição atual não pôde ser conferida. Nenhuma substituição foi sugerida.");
  else if (input.descriptionTooLong) notes.push("A descrição atual foi preservada para não cortar informações.");
  else {
    const additions = getFacts(plan.descriptionAttributeIds).filter(f => !contains(input.description, f.value));
    const candidate = (paragraphs(input.description) || input.title) + "\n\nFicha técnica\n" + additions.map(f => f.label + ": " + f.value).join("\n");
    if (additions.length && candidate.length <= 4000) description = candidate;
  }
  if (input.contentRemoved) notes.push("Links ou contatos não foram usados; revise o texto final.");
  if (description || title !== input.title) notes.push("Só foram usados dados do anúncio escolhido. Revise antes de aplicar.");
  else if (!notes.length) notes.push("Não encontrei uma mudança de texto que pudesse confirmar no anúncio atual.");
  return { title: title !== input.title && title.length >= 10 ? title : null, description, notes, keptCurrentDescription: Boolean(description && input.description) };
}
