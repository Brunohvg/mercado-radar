import assert from "node:assert/strict";
import test from "node:test";
import { loadTs } from "./load-ts.mjs";

const { catalogReviewHref, listingReturnHref, catalogSearchSeed, listingAssistantEntry } = await loadTs("../lib/catalog-navigation.ts");
const saved = "cm00000000000000000000000";
const study = "cm11111111111111111111111";
const quote = "cm22222222222222222222222";
const parse = (href) => new URL(href, "https://radar.test");

test("catalog sends seller from advanced quote back to the exact quote and saved draft", () => {
  const context = { produto: "Fita floral 2 + 2", modo: "completo", estudo: study, cotacao: quote, rascunho: saved };
  const outbound = parse(catalogReviewHref(context));
  assert.equal(outbound.pathname, "/assistente-anuncios/catalogo");
  assert.equal(catalogSearchSeed(Object.fromEntries(outbound.searchParams)), context.produto);
  const inbound = parse(listingReturnHref(Object.fromEntries(outbound.searchParams)));
  assert.equal(inbound.pathname, "/assistente-anuncios");
  assert.deepEqual(Object.fromEntries(inbound.searchParams), context);
});

test("simple extension flow preserves public reference and resumes the same listing draft", () => {
  const context = { produto: "Kit Fita", origem: "extensao", referencia: "MLBU1234567", base: "MLB1234568", rascunho: saved };
  const outbound = parse(catalogReviewHref(context));
  const inbound = parse(listingReturnHref(Object.fromEntries(outbound.searchParams)));
  assert.deepEqual(Object.fromEntries(inbound.searchParams), context);
  assert.equal(inbound.searchParams.has("modo"), false);
});

test("back link is rebuilt from known keys; external URLs and invalid IDs cannot redirect", () => {
  assert.equal(listingReturnHref({ retorno: "https://example.com/away", next: "//example.com", rascunho: "../evil", modo: "legacy", origem: "malformed", referencia: "https://example.com", base: "javascript:fake", estudo: ["cm00000000000000000000000"], cotacao: "/admin" }), "/assistente-anuncios");
  assert.equal(parse(listingReturnHref({ produto: "x".repeat(200) })).searchParams.get("produto").length, 180);
  assert.equal(listingReturnHref(), "/assistente-anuncios");
});

test("only explicit complete mode or supported references open the advanced tool", () => {
  assert.equal(listingAssistantEntry({ modo: "legado", origem: "antiga", referencia: "https://site.test" }).advanced, false);
  assert.equal(listingAssistantEntry({ referencia: "MLB1234567", estudo: study, cotacao: "qualquer" }).advanced, false);
  assert.equal(listingAssistantEntry({ origem: "concorrencia", referencia: "mlb1234567" }).referenceId, "MLB1234567");
  assert.equal(listingAssistantEntry({ origem: "concorrencia", referencia: "mlb1234567" }).advanced, true);
  assert.equal(listingAssistantEntry({ estudo: study, cotacao: quote }).advanced, true);
});
test("extension and saved bookmarks default to the main wizard", () => {
  assert.equal(listingAssistantEntry({ origem: "extensao", referencia: "MLBU1234567", estudo: study, cotacao: quote }).advanced, false);
  assert.equal(listingAssistantEntry({ rascunho: saved }).advanced, false);
  assert.equal(listingAssistantEntry({ rascunho: saved }).draftId, saved);
  assert.equal(listingAssistantEntry({ modo: "completo", rascunho: saved }).advanced, true);
});
