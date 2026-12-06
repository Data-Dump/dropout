import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  TAKEAWAY_TABLE,
  isTakeawayTable,
  normalizeTableNumber,
  getItemParcelChargeRupees,
  getItemParcelChargePaise,
  getTakeawayFlatParcelChargeRupees,
  getTakeawayFlatParcelChargePaise,
} from "../src/lib/utils.ts";

describe("Takeaway routing and flat order-level parcel charges", () => {
  it("recognizes Takeaway table identifiers without colliding with dining tables", () => {
    assert.equal(TAKEAWAY_TABLE, "Takeaway");
    assert.equal(isTakeawayTable("Takeaway"), true);
    assert.equal(isTakeawayTable("  takeaway  "), true);
    assert.equal(isTakeawayTable("Table 01"), false);
    assert.equal(isTakeawayTable(null), false);
    assert.equal(normalizeTableNumber("Takeaway"), null);
    assert.equal(normalizeTableNumber("table-03"), "Table 03");
  });

  it("charges flat ₹10 for non-pizza takeaway orders and flat ₹15 when pizza is present", () => {
    assert.equal(getTakeawayFlatParcelChargeRupees([]), 0);
    assert.equal(
      getTakeawayFlatParcelChargeRupees([
        { name: "Masala Chai", categoryName: "Beverages" },
        { name: "Veg Burger", categoryName: "Burgers" },
        { name: "French Fries", categoryName: "Snacks" },
      ]),
      10
    );
    assert.equal(
      getTakeawayFlatParcelChargePaise([
        { name: "Masala Chai", categoryName: "Beverages" },
      ]),
      1000
    );
    assert.equal(
      getTakeawayFlatParcelChargeRupees([
        { name: "Masala Chai", categoryName: "Beverages" },
        { name: "Margherita", categoryName: "Pizzas" },
        { name: "Farmhouse Pizza", categoryName: "Pizzas" },
      ]),
      15
    );
    assert.equal(
      getTakeawayFlatParcelChargePaise([
        { name: "Margherita Pizza", categoryName: "Pizzas", categoryId: "cat-pizza" },
      ]),
      1500
    );
  });

  it("keeps dine-in per-unit parcel helper unchanged for main menu", () => {
    assert.equal(getItemParcelChargeRupees("Margherita Pizza", "Pizzas", "cat-pizza"), 15);
    assert.equal(getItemParcelChargePaise("Margherita Pizza", "Pizzas", "cat-pizza"), 1500);
    assert.equal(getItemParcelChargeRupees("Masala Chai", "Chai & Beverages", "cat-beverages"), 10);
    assert.equal(getItemParcelChargePaise("Masala Chai", "Chai & Beverages", "cat-beverages"), 1000);
  });
});
