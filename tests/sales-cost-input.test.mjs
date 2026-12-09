import test from "node:test";
import assert from "node:assert/strict";
import { parseListingNumber } from "../lib/listing-number.ts";

test("seller can paste a cost with a decimal dot or comma without changing its magnitude", () => {
  assert.equal(parseListingNumber("3.42"), 3.42);
  assert.equal(parseListingNumber("3,42"), 3.42);
  assert.equal(parseListingNumber(" 1.234,56 "), 1234.56);
});

test("malformed seller costs are not silently interpreted", () => {
  for (const input of ["", "3..42", "1,234.56", "3,42,1", "R$ 3,42", "3e2"]) {
    assert.ok(Number.isNaN(parseListingNumber(input)), input);
  }
});
