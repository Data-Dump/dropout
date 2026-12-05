import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getIstDateKey, getIstStartOfDay } from "../src/lib/utils.ts";

describe("IST Midnight Reset for Today's Gross Sales & Reports", () => {
  it("rolls over calendar date strictly at 12:00 AM IST regardless of UTC offset", () => {
    const beforeMidnightIst = new Date("2026-12-04T23:59:59+05:30");
    const afterMidnightIst = new Date("2026-12-05T00:00:01+05:30");

    assert.equal(getIstDateKey(beforeMidnightIst), "2026-12-04");
    assert.equal(getIstDateKey(afterMidnightIst), "2026-12-05");

    const startOfDec5Ist = getIstStartOfDay(afterMidnightIst, 0);
    assert.equal(startOfDec5Ist.toISOString(), "2026-12-04T18:30:00.000Z");
    assert.equal(beforeMidnightIst.getTime() < startOfDec5Ist.getTime(), true);
    assert.equal(afterMidnightIst.getTime() >= startOfDec5Ist.getTime(), true);
  });

  it("computes Yesterday IST window strictly from 00:00:00.000 to 23:59:59.999 IST", () => {
    const now = new Date("2026-12-05T10:15:00+05:30");
    const yesterdayStart = getIstStartOfDay(now, 1);
    const yesterdayEnd = new Date(getIstStartOfDay(now, 0).getTime() - 1);

    assert.equal(yesterdayStart.toISOString(), "2026-12-03T18:30:00.000Z");
    assert.equal(yesterdayEnd.toISOString(), "2026-12-04T18:29:59.999Z");
    assert.equal(getIstDateKey(yesterdayStart), "2026-12-04");
    assert.equal(getIstDateKey(yesterdayEnd), "2026-12-04");
  });
});
