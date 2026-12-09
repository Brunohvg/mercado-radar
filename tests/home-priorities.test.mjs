import assert from "node:assert/strict";
import test from "node:test";
import { loadTs } from "./load-ts.mjs";
const { canSayNoPriorities, homePriorities } = await loadTs("../lib/home-priorities.ts");

const action = (kind, item, overrides = {}) => ({
  kind, id: kind + item, mlItemId: item, cta: { href: "/reposicao" },
  ...overrides,
});

test("the three spots aren't filled by one listing, and prices point to review", () => {
  const result = homePriorities([
    action("LOSS", "MLB1", { execute: { type: "PRICE", current: 10, suggested: 22 } }),
    action("BUYBOX", "MLB1"),
    action("RESTOCK", "MLB2"),
    action("QUESTION", "MLB1", { id: "q1", execute: { type: "ANSWER" } }),
  ], true);
  assert.deepEqual(result.map(row => row.action.kind), ["LOSS", "RESTOCK", "QUESTION", "BUYBOX"]);
  assert.equal(result[0].href, "/anuncios?item=MLB1");
  assert.equal(result[0].inline, false);
  assert.match(result[0].reason, /possível/);
  assert.equal(result[2].inline, true);
  assert.equal(result[3].repeated, true);
});

test("incomplete data cannot produce stock recommendations or all-clear copy", () => {
  const result = homePriorities([action("RESTOCK", "MLB1"), action("IDLE_STOCK", "MLB2"), action("ADD_COST", "MLB1")], false);
  assert.deepEqual(result.map(row => row.action.kind), ["ADD_COST"]);
  const complete = { dashboardHistoryComplete: true, briefingHistoryComplete: true, omitted: 0, assumptions: [] };
  assert.equal(canSayNoPriorities(complete), true);
  assert.equal(canSayNoPriorities({ ...complete, briefingHistoryComplete: undefined }), false);
  assert.equal(canSayNoPriorities({ ...complete, assumptions: ["Perguntas indisponíveis"] }), false);
  assert.equal(canSayNoPriorities({ ...complete, omitted: 1 }), false);
});
