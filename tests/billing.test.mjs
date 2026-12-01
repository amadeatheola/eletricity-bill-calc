import test from "node:test";
import assert from "node:assert/strict";
import { billingPeriod, periodDays, splitBill } from "../lib/billing.ts";
import { hashPassword, constantTimeEqual } from "../lib/password.ts";
test("billing dates are half-open, valid, and leap-year aware", () => {
  assert.equal(periodDays("2024-02-22", "2024-03-22").length, 29);
  assert.equal(periodDays("2026-10-22", "2026-11-22").length, 31);
  assert.deepEqual(periodDays("2026-11-01", "2026-11-02"), ["2026-11-01"]);
  for (const [start, end] of [
    ["2026-02-30", "2026-03-04"],
    ["2026-11-01", "2026-11-01"],
    ["2026-11-02", "2026-11-01"],
    ["2026-01-01", "2026-12-01"],
  ])
    assert.throws(() => periodDays(start, end));
});
test("cycle defaults handle year boundaries and short months", () => {
  assert.deepEqual(billingPeriod("2026-01", 22), {
    start: "2025-12-22",
    end: "2026-01-22",
  });
  assert.deepEqual(billingPeriod("2024-03", 31), {
    start: "2024-02-29",
    end: "2024-03-31",
  });
  assert.deepEqual(billingPeriod("2026-02", 31), {
    start: "2026-01-31",
    end: "2026-02-28",
  });
  assert.throws(() => billingPeriod("2026-13", 22));
});
test("each day is split by that day’s occupancy, not total person-days", () => {
  const s = splitBill(30000, "2026-11-01", "2026-11-04", [
    { id: "a", days: ["2026-11-01", "2026-11-02", "2026-11-03"] },
    { id: "b", days: ["2026-11-02", "2026-11-03"] },
    { id: "c", days: ["2026-11-03"] },
    { id: "away", days: [] },
  ]);
  assert.deepEqual(
    s.shares.map((x) => x.cents),
    [18334, 8333, 3333, 0],
  );
});
test("unoccupied days are shared only by participating residents", () => {
  const s = splitBill(30000, "2026-11-01", "2026-11-04", [
    { id: "a", days: ["2026-11-01"] },
    { id: "b", days: ["2026-11-02"] },
    { id: "away", days: [] },
  ]);
  assert.equal(s.vacantDays, 1);
  assert.deepEqual(
    s.shares.map((x) => x.cents),
    [15000, 15000, 0],
  );
  assert.throws(() =>
    splitBill(100, "2026-11-01", "2026-11-02", [{ id: "a", days: [] }]),
  );
});
test("largest-remainder rounding is exact and independent of input order", () => {
  const people = ["c", "b", "a"].map((id) => ({ id, days: ["2026-11-01"] }));
  const s = splitBill(100, "2026-11-01", "2026-11-02", people);
  assert.deepEqual(
    s.shares.map((x) => x.cents),
    [33, 33, 34],
  );
  const reversed = splitBill(
    100,
    "2026-11-01",
    "2026-11-02",
    [...people].reverse(),
  );
  assert.deepEqual(
    Object.fromEntries(s.shares.map((x) => [x.id, x.cents])),
    Object.fromEntries(reversed.shares.map((x) => [x.id, x.cents])),
  );
});
test("invalid dates, duplicate people and duplicate days are rejected", () => {
  for (const people of [
    [{ id: "a", days: ["2026-11-02"] }],
    [{ id: "a", days: ["2026-11-01", "2026-11-01"] }],
    [
      { id: "a", days: ["2026-11-01"] },
      { id: "a", days: [] },
    ],
  ])
    assert.throws(() => splitBill(100, "2026-11-01", "2026-11-02", people));
  for (const amount of [-1, 0, 1.5, NaN, Infinity, 100000001])
    assert.throws(() =>
      splitBill(amount, "2026-11-01", "2026-11-02", [
        { id: "a", days: ["2026-11-01"] },
      ]),
    );
});
test("varied 50-person calendars conserve every cent", () => {
  const days = periodDays("2026-10-22", "2026-11-22");
  for (let seed = 1; seed <= 150; seed++) {
    const people = Array.from({ length: 1 + (seed % 50) }, (_, i) => ({
      id: String(i).padStart(2, "0"),
      days: days.filter(
        (_, j) => i === 0 || (j * 7 + i * 11 + seed) % ((i % 5) + 2) === 0,
      ),
    }));
    const total = 1 + ((seed * 712129) % 100000000);
    const result = splitBill(total, days[0], "2026-11-22", people);
    assert.equal(
      result.shares.reduce((sum, s) => sum + s.cents, 0),
      total,
    );
    assert.ok(
      result.shares.every((s) => Number.isInteger(s.cents) && s.cents >= 0),
    );
  }
});
test("household password hashes use unique salts and reject wrong passwords", async () => {
  const hash = await hashPassword("correct-password", "salt-one");
  assert.equal(hash.length, 64);
  assert.ok(
    constantTimeEqual(hash, await hashPassword("correct-password", "salt-one")),
  );
  assert.ok(
    !constantTimeEqual(hash, await hashPassword("wrong-password", "salt-one")),
  );
  assert.ok(
    !constantTimeEqual(
      hash,
      await hashPassword("correct-password", "salt-two"),
    ),
  );
});
