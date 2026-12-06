import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  TAKEAWAY_TABLE,
  isTakeawayTable,
  normalizeTableNumber,
  getItemParcelChargeRupees,
  getItemParcelChargePaise,
} from "../src/lib/utils.ts";

describe("Takeaway routing and automatic parcel charge helpers", () => {
  it("recognizes Takeaway table identifiers without colliding with dining tables", () => {
    assert.equal(TAKEAWAY_TABLE, "Takeaway");
    assert.equal(isTakeawayTable("Takeaway"), true);
    assert.equal(isTakeawayTable("  takeaway  "), true);
    assert.equal(isTakeawayTable("Table 01"), false);
    assert.equal(isTakeawayTable(null), false);
    assert.equal(normalizeTableNumber("Takeaway"), null);
    assert.equal(normalizeTableNumber("table-03"), "Table 03");
  });

  it("calculates per-unit parcel packing charges accurately for takeaway items", () => {
    assert.equal(getItemParcelChargeRupees("Margherita Pizza", "Pizzas", "cat-pizza"), 15);
    assert.equal(getItemParcelChargePaise("Margherita Pizza", "Pizzas", "cat-pizza"), 1500);
    assert.equal(getItemParcelChargeRupees("Masala Chai", "Chai & Beverages", "cat-beverages"), 10);
    assert.equal(getItemParcelChargePaise("Masala Chai", "Chai & Beverages", "cat-beverages"), 1000);
  });
});
