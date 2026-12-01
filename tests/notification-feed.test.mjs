import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";
const { buildFeed, refFromResource } = await loadTs("../lib/notification-feed.ts");

test("avisos repetidos do mesmo recurso viram um só, mais recente primeiro", () => {
  const feed = buildFeed([
    { topic: "questions", resource: "/questions/123", createdAt: "2026-12-01T10:00:00Z" },
    { topic: "questions", resource: "/questions/123", createdAt: "2026-12-01T10:01:00Z" },
    { topic: "orders_v2", resource: "/orders/2000001", createdAt: "2026-12-01T11:00:00Z" },
    { topic: "catalog_item_competition_status", resource: "/items/MLB123456/price_to_win", createdAt: "2026-12-01T09:00:00Z" },
  ]);
  assert.equal(feed.length, 3);
  assert.equal(feed[0].kind, "order");
  assert.equal(feed[1].kind, "question");
  assert.equal(feed[1].repeats, 2);
  assert.equal(feed[2].href, "/anuncios?item=MLB123456");
});

test("tópico desconhecido aparece como aviso genérico, sem quebrar", () => {
  const [e] = buildFeed([{ topic: "novidade", resource: "/x/1", createdAt: new Date() }]);
  assert.equal(e.kind, "other");
  assert.match(e.title, /novidade/);
  assert.equal(refFromResource("/orders/987"), "987");
});
