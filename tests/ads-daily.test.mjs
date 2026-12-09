import assert from "node:assert/strict";
import { test } from "node:test";
import { adsDate, advertiserListsCampaign, readAdsDays } from "../lib/ads-daily.ts";

test("Publicidade usa o calendário de São Paulo, inclusive depois da meia-noite UTC", () => {
  const now = new Date("2026-12-09T01:30:00Z");
  assert.equal(adsDate(0, now), "2026-12-08");
  assert.equal(adsDate(-29, now), "2026-11-09");
});

test("dias ausentes, inválidos e duplicados não viram zero nem são somados", () => {
  assert.deepEqual(readAdsDays([
    { date: "2026-12-06", cost: 0, total_amount: 0 },
    { date: "2026-12-07", cost: 1, total_amount: 3 },
    { date: "2026-12-07", cost: 12, total_amount: 18 },
    { date: "2026-12-08", cost: null, total_amount: 0 },
    { date: "2026-12-03", cost: 5, total_amount: 50 },
    { date: "2026-12-05", cost: 2, total_amount: 6 },
    { date: "2026-12-09", cost: 3, total_amount: Infinity },
  ], "2026-12-04", "2026-12-09"), [
    { date: "2026-12-05", cost: 2, revenue: 6 },
    { date: "2026-12-06", cost: 0, revenue: 0 },
  ]);
});

test("só IDs comprovados na lista de campanhas autorizam a leitura", () => {
  assert.equal(advertiserListsCampaign([{ id: 123 }, { id: "19800000000987654321" }], "123"), true);
  assert.equal(advertiserListsCampaign([{ id: "19800000000987654321" }], "19800000000987654321"), true);
  assert.equal(advertiserListsCampaign([{ id: 123 }], "456"), false);
  assert.equal(advertiserListsCampaign([{ id: 9007199254740992 }], "9007199254740992"), false);
  assert.equal(advertiserListsCampaign({ id: 123 }, "123"), false);
});
