import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";
const { lookupCep, addressLine, normalizeCep } = await loadTs("../lib/sourcing/cep.ts");

const res = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("CEP preenche rua, bairro, cidade e UF pelo ViaCEP", async () => {
  const a = await lookupCep("30130-010", async (url) => {
    assert.match(String(url), /viacep\.com\.br\/ws\/30130010\/json/);
    return res(200, { logradouro: "Avenida Afonso Pena", bairro: "Centro", localidade: "Belo Horizonte", uf: "MG" });
  });
  assert.deepEqual(a, { cep: "30130-010", street: "Avenida Afonso Pena", district: "Centro", city: "Belo Horizonte", state: "MG", source: "VIACEP" });
  assert.equal(addressLine(a), "Avenida Afonso Pena, Centro");
});

test("ViaCEP fora do ar usa a BrasilAPI", async () => {
  const a = await lookupCep("01001000", async (url) => {
    if (String(url).includes("viacep")) throw new Error("timeout");
    return res(200, { street: "Praça da Sé", neighborhood: "Sé", city: "São Paulo", state: "SP" });
  });
  assert.equal(a.source, "BRASILAPI");
  assert.equal(a.city, "São Paulo");
});

test("CEP inexistente e CEP inválido têm mensagens próprias", async () => {
  await assert.rejects(lookupCep("99999999", async (url) => (String(url).includes("viacep") ? res(200, { erro: true }) : res(404, {}))), /não encontrado/);
  await assert.rejects(lookupCep("123", async () => res(200, {})), /inválido/);
  assert.equal(normalizeCep("12.345-678"), "12345678");
});
