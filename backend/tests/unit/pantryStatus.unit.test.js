const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  DEFAULT_EXPIRING_SOON_DAYS,
  EXPIRY_STATUSES,
  toUtcStartOfDay,
  normalizeExpiryDate,
  getDaysRemaining,
  getExpiryStatus,
  isLowStockItem,
  computePantryStatus,
} = require("../../src/utils/pantryStatus");

describe("pantryStatus pure helpers", () => {
  const now = new Date("2026-12-20T18:45:00.000Z");

  it("exposes expected defaults and status enums", () => {
    assert.equal(DEFAULT_EXPIRING_SOON_DAYS, 7);
    assert.deepEqual(
      [...EXPIRY_STATUSES],
      ["no_expiry", "expired", "expiring_soon", "fresh"]
    );
  });

  it("normalizes valid dates to UTC calendar midnight and rejects rollover dates", () => {
    assert.equal(
      toUtcStartOfDay("2026-12-20").toISOString(),
      "2026-12-20T00:00:00.000Z"
    );
    assert.equal(
      toUtcStartOfDay("2026-12-20T23:59:59.999Z").toISOString(),
      "2026-12-20T00:00:00.000Z"
    );
    assert.equal(toUtcStartOfDay("2026-02-31"), null);
    assert.equal(toUtcStartOfDay("2026-02-31T00:00:00.000Z"), null);
    assert.equal(toUtcStartOfDay("2026-04-31T12:00:00Z"), null);
    assert.equal(
      toUtcStartOfDay("2026-12-20T00:30:00+05:30").toISOString(),
      "2026-12-19T00:00:00.000Z"
    );
    assert.equal(toUtcStartOfDay(1766188800000), null);
    assert.equal(toUtcStartOfDay(true), null);
    assert.equal(toUtcStartOfDay({}), null);
    assert.equal(toUtcStartOfDay("invalid"), null);
    assert.equal(toUtcStartOfDay(null), null);
    assert.equal(Number.isNaN(normalizeExpiryDate("2026-02-31").getTime()), true);
    assert.equal(
      Number.isNaN(normalizeExpiryDate("2026-02-31T00:00:00.000Z").getTime()),
      true
    );
    assert.equal(
      Number.isNaN(normalizeExpiryDate("2026-04-31T12:00:00Z").getTime()),
      true
    );
    assert.equal(Number.isNaN(normalizeExpiryDate(1766188800000).getTime()), true);
    assert.equal(Number.isNaN(normalizeExpiryDate(true).getTime()), true);
    assert.equal(Number.isNaN(normalizeExpiryDate({}).getTime()), true);
    assert.equal(
      normalizeExpiryDate("2026-12-20T00:30:00+05:30").toISOString(),
      "2026-12-19T00:00:00.000Z"
    );
  });

  it("treats missing expiryDate as no_expiry with null daysRemaining", () => {
    assert.deepEqual(getExpiryStatus(null, { now }), {
      daysRemaining: null,
      expiryStatus: "no_expiry",
    });
    assert.deepEqual(getExpiryStatus(undefined, { now }), {
      daysRemaining: null,
      expiryStatus: "no_expiry",
    });
    assert.equal(getDaysRemaining(null, now), null);
  });

  it("classifies previous UTC day as expired, today as expiring_soon, day 7 as expiring_soon, and day 8 as fresh", () => {
    assert.deepEqual(getExpiryStatus("2026-12-19", { now }), {
      daysRemaining: -1,
      expiryStatus: "expired",
    });

    assert.deepEqual(getExpiryStatus("2026-12-20", { now }), {
      daysRemaining: 0,
      expiryStatus: "expiring_soon",
    });

    assert.deepEqual(getExpiryStatus("2026-12-27", { now }), {
      daysRemaining: 7,
      expiryStatus: "expiring_soon",
    });

    assert.deepEqual(getExpiryStatus("2026-12-28", { now }), {
      daysRemaining: 8,
      expiryStatus: "fresh",
    });
  });

  it("supports configurable expiringSoonDays windows including 0", () => {
    assert.deepEqual(
      getExpiryStatus("2026-12-20", { now, expiringSoonDays: 0 }),
      { daysRemaining: 0, expiryStatus: "expiring_soon" }
    );
    assert.deepEqual(
      getExpiryStatus("2026-12-21", { now, expiringSoonDays: 0 }),
      { daysRemaining: 1, expiryStatus: "fresh" }
    );
    assert.deepEqual(
      getExpiryStatus("2026-12-23", { now, expiringSoonDays: 3 }),
      { daysRemaining: 3, expiryStatus: "expiring_soon" }
    );
    assert.deepEqual(
      getExpiryStatus("2026-12-24", { now, expiringSoonDays: 3 }),
      { daysRemaining: 4, expiryStatus: "fresh" }
    );

    assert.throws(
      () => getExpiryStatus("2026-12-20", { now, expiringSoonDays: -1 }),
      TypeError
    );
    assert.throws(
      () => getExpiryStatus("2026-12-20", { now, expiringSoonDays: 2.5 }),
      TypeError
    );
  });

  it("computes low-stock status deterministically using quantity <= lowStockThreshold", () => {
    assert.equal(isLowStockItem(0.5, null), false);
    assert.equal(isLowStockItem(0.5, undefined), false);
    assert.equal(isLowStockItem(0.5, 0.5), true);
    assert.equal(isLowStockItem(0.4, 0.5), true);
    assert.equal(isLowStockItem(0.6, 0.5), false);
    assert.equal(isLowStockItem(1, 0), false);

    assert.throws(() => isLowStockItem(Number.NaN, 1), TypeError);
    assert.throws(() => isLowStockItem(1, -1), TypeError);
  });

  it("computes combined pantry status without mutating input objects", () => {
    const item = Object.freeze({
      quantity: 0.5,
      unit: "kg",
      expiryDate: new Date("2026-12-22T15:00:00.000Z"),
      lowStockThreshold: 0.5,
    });

    const result = computePantryStatus(item, { now, expiringSoonDays: 7 });
    assert.deepEqual(result, {
      daysRemaining: 2,
      expiryStatus: "expiring_soon",
      isLowStock: true,
    });
    assert.equal(item.expiryDate.toISOString(), "2026-12-22T15:00:00.000Z");
  });
});
