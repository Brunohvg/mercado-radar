import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";
const { groupListings } = await loadTs("../lib/listing-groups.ts");

const titles = [
  ["MLB1", "Ilhós No 54 Baxmann Em Alumínio Pacote Com 1.000 Unidades Dourado"],
  ["MLB2", "Ilhós No 54 Baxmann Em Alumínio Pacote Com 1.000 Unidades Rosa"],
  ["MLB3", "Ilhós No 54 Baxmann Em Alumínio Pacote Com 1.000 Unidades Azul-claro"],
  ["MLB4", "Kit 100 Bases Chaveiro Argola Dupla 24mm Corrente Triângulo Prata"],
  ["MLB5", "Kit 300 Bases Chaveiro Argola Dupla 24mm Corrente Triângulo Prata"],
  ["MLB6", "Fio Encerado Cifa 1mm 100% Poliéster Costura E Macramê Kit 2 Branco Branco - 2"],
  ["MLB7", "Fio Encerado Cifa 1mm 100% Poliéster Costura E Macramê Kit 2 Branco Branco - 2"],
  ["MLB8", "Kit 2 Arames Encapados No22 10m Verde E Branco Artesanato"],
  ["MLB9", "Kit 2 Arames Encapados No26 10m Verde E Branco Artesanato"],
  ["MLB10", "Tesoura Artesanato Impt Titanio Lilás Cabo Ergonomico Aço Afiado"],
  ["MLB11", "Kit 1000 Ilhós No 54 Baxmann Alumínio 5 Cores Artesanato Kit Clássico"],
].map(([mlItemId, title]) => ({ mlItemId, title }));
const groups = groupListings(titles);
const of = (id) => groups.find((g) => g.members.some((m) => m.item.mlItemId === id));

test("cores do mesmo item viram um produto com a cor como variação", () => {
  const g = of("MLB1");
  assert.equal(g.members.length, 3);
  assert.equal(g.name, "Ilhós No 54 Baxmann Em Alumínio Pacote Com 1.000 Unidades");
  assert.deepEqual(g.members.map((m) => m.variant), ["Dourado", "Rosa", "Azul-claro"]);
});

test("tamanhos de kit ficam juntos e a variação diz o tamanho", () => {
  const g = of("MLB4");
  assert.equal(g.members.length, 2);
  assert.deepEqual(g.members.map((m) => m.variant), ["Kit 100", "Kit 300"]);
  assert.equal(g.name, "Bases Chaveiro Argola Dupla 24mm Corrente Triângulo Prata");
});

test("título igual é marcado como anúncio repetido", () => {
  const g = of("MLB6");
  assert.equal(g.members.length, 2);
  assert.equal(g.repeatedCount, 2);
});

test("produtos diferentes não se misturam", () => {
  assert.notEqual(of("MLB8"), of("MLB9"));
  assert.notEqual(of("MLB11"), of("MLB1"));
  assert.equal(of("MLB10").members.length, 1);
  assert.equal(of("MLB10").name, titles[9].title);
});

test("mesmo produto de catálogo agrupa mesmo com títulos diferentes", () => {
  const g = groupListings([
    { mlItemId: "A", title: "Pistola cola quente 20w", catalogProductId: "MLB123" },
    { mlItemId: "B", title: "Aplicador de silicone bivolt", catalogProductId: "MLB123" },
  ]);
  assert.equal(g.length, 1);
});
