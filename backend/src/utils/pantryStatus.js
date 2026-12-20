const DEFAULT_EXPIRING_SOON_DAYS = 7;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const EXPIRY_STATUSES = Object.freeze([
  "no_expiry",
  "expired",
  "expiring_soon",
  "fresh",
]);

const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})[Tt]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[Zz]|[+-]\d{2}:?\d{2})$/;

const isValidCalendarDate = (year, month, day) => {
  const parsed = new Date(Date.UTC(year, month - 1, day));
  // Guard against calendar rollover such as 2026-02-31 -> 2026-03-03
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
};

const toUtcStartOfDay = (value) => {
  if (value === null || value === undefined) {
    return null;
  }

  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) {
      return null;
    }
    return new Date(
      Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate())
    );
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return null;
    }

    const dateOnlyMatch = trimmed.match(DATE_ONLY_REGEX);
    if (dateOnlyMatch) {
      const year = Number(dateOnlyMatch[1]);
      const month = Number(dateOnlyMatch[2]);
      const day = Number(dateOnlyMatch[3]);
      if (!isValidCalendarDate(year, month, day)) {
        return null;
      }
      return new Date(Date.UTC(year, month - 1, day));
    }

    const isoMatch = trimmed.match(ISO_DATETIME_REGEX);
    if (isoMatch) {
      const year = Number(isoMatch[1]);
      const month = Number(isoMatch[2]);
      const day = Number(isoMatch[3]);
      if (!isValidCalendarDate(year, month, day)) {
        return null;
      }
      const parsed = new Date(trimmed);
      if (!Number.isFinite(parsed.getTime())) {
        return null;
      }
      return new Date(
        Date.UTC(
          parsed.getUTCFullYear(),
          parsed.getUTCMonth(),
          parsed.getUTCDate()
        )
      );
    }

    return null;
  }

  return null;
};

// Mongoose setter: normalizes valid Date objects and strict ISO date/datetime strings
// to UTC midnight while turning invalid or unsupported inputs into Invalid Date so casting fails.
const normalizeExpiryDate = (value) => {
  if (value === null || value === undefined) {
    return value;
  }

  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) {
      return value;
    }
    return new Date(
      Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate())
    );
  }

  if (typeof value === "string") {
    const normalized = toUtcStartOfDay(value);
    return normalized || new Date(Number.NaN);
  }

  // Reject numeric timestamps, booleans, objects, arrays, and other unsupported types.
  return new Date(Number.NaN);
};

const getDaysRemaining = (expiryDate, now = new Date()) => {
  if (expiryDate === null || expiryDate === undefined) {
    return null;
  }

  const expiryUtc = toUtcStartOfDay(expiryDate);
  if (!expiryUtc) {
    throw new TypeError("expiryDate must be a valid Date or ISO date string.");
  }

  const todayUtc = toUtcStartOfDay(now);
  if (!todayUtc) {
    throw new TypeError("now must be a valid Date or ISO date string.");
  }

  return Math.round((expiryUtc.getTime() - todayUtc.getTime()) / MS_PER_DAY);
};

const getExpiryStatus = (
  expiryDate,
  { now = new Date(), expiringSoonDays = DEFAULT_EXPIRING_SOON_DAYS } = {}
) => {
  if (!Number.isInteger(expiringSoonDays) || expiringSoonDays < 0) {
    throw new TypeError("expiringSoonDays must be a non-negative integer.");
  }

  if (expiryDate === null || expiryDate === undefined) {
    return { daysRemaining: null, expiryStatus: "no_expiry" };
  }

  const daysRemaining = getDaysRemaining(expiryDate, now);
  if (daysRemaining < 0) {
    return { daysRemaining, expiryStatus: "expired" };
  }
  if (daysRemaining <= expiringSoonDays) {
    return { daysRemaining, expiryStatus: "expiring_soon" };
  }
  return { daysRemaining, expiryStatus: "fresh" };
};

const isLowStockItem = (quantity, lowStockThreshold) => {
  if (lowStockThreshold === null || lowStockThreshold === undefined) {
    return false;
  }

  if (typeof quantity !== "number" || !Number.isFinite(quantity)) {
    throw new TypeError("quantity must be a finite number.");
  }

  if (
    typeof lowStockThreshold !== "number" ||
    !Number.isFinite(lowStockThreshold) ||
    lowStockThreshold < 0
  ) {
    throw new TypeError(
      "lowStockThreshold must be a non-negative finite number or null."
    );
  }

  return quantity <= lowStockThreshold;
};

const computePantryStatus = (item, options = {}) => {
  if (!item || typeof item !== "object") {
    throw new TypeError("Pantry item object is required.");
  }

  const { daysRemaining, expiryStatus } = getExpiryStatus(
    item.expiryDate,
    options
  );
  const isLowStock = isLowStockItem(item.quantity, item.lowStockThreshold);

  return {
    daysRemaining,
    expiryStatus,
    isLowStock,
  };
};

module.exports = {
  DEFAULT_EXPIRING_SOON_DAYS,
  EXPIRY_STATUSES,
  toUtcStartOfDay,
  normalizeExpiryDate,
  getDaysRemaining,
  getExpiryStatus,
  isLowStockItem,
  computePantryStatus,
};
