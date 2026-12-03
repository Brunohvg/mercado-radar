import assert from "node:assert/strict";
import test from "node:test";
import { loadTs } from "./load-ts.mjs";
const { resolvePeriod, previousPeriod } = await loadTs("../lib/period.ts");
// 02/12/2026 22:10 em Brasília = 03/12/2026 01:10 UTC.
const now = new Date("2026-12-03T01:10:00Z");
const q = (o) => new URLSearchParams(o);
test("hoje and ontem follow the Brasília calendar day", () => {
  const hoje = resolvePeriod(q({ periodo: "hoje" }), now);
  assert.equal(hoje.from.toISOString(), "2026-12-02T03:00:00.000Z");
  assert.equal(hoje.fromDate, "2026-12-02");
  const ontem = resolvePeriod(q({ periodo: "ontem" }), now);
  assert.equal(ontem.from.toISOString(), "2026-12-01T03:00:00.000Z");
  assert.equal(ontem.to.toISOString(), "2026-12-02T03:00:00.000Z");
});
test("este mês e mês passado", () => {
  const mes = resolvePeriod(q({ periodo: "mes" }), now);
  assert.equal(mes.fromDate, "2026-12-01");
  const passado = resolvePeriod(q({ periodo: "mes-passado" }), now);
  assert.equal(passado.from.toISOString(), "2026-11-01T03:00:00.000Z");
  assert.equal(passado.to.toISOString(), "2026-12-01T03:00:00.000Z");
  assert.equal(passado.label, "Mês passado");
});
test("custom range is inclusive, ordered and capped at today", () => {
  const p = resolvePeriod(q({ periodo: "personalizado", de: "2026-11-15", ate: "2026-11-01" }), now);
  assert.equal(p.fromDate, "2026-11-01");
  assert.equal(p.to.toISOString(), "2026-11-16T03:00:00.000Z");
  assert.equal(p.label, "01/11/2026 a 15/11/2026");
  const future = resolvePeriod(q({ periodo: "personalizado", de: "2026-11-20", ate: "2027-01-01" }), now);
  assert.equal(future.toDate, "2026-12-02");
});
test("legacy days keep the rolling window and hoje compares with yesterday until the same hour", () => {
  const p = resolvePeriod(q({ days: "30" }), now);
  assert.equal(p.key, "30");
  assert.equal(p.syncDays, 30);
  const hoje = resolvePeriod(q({ periodo: "hoje" }), now);
  const prev = previousPeriod(hoje);
  assert.equal(prev.from.toISOString(), "2026-12-01T03:00:00.000Z");
  assert.equal(prev.to.getTime(), hoje.to.getTime() - 86_400_000);
});
