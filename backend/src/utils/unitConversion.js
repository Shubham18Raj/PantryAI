const UNIT_TYPES = Object.freeze(["mass", "volume", "count"]);

const CANONICAL_UNIT_BY_TYPE = Object.freeze({
  mass: "g",
  volume: "ml",
  count: "piece",
});

const CANONICAL_UNITS = Object.freeze(Object.values(CANONICAL_UNIT_BY_TYPE));

// Standard exact intra-dimension conversion factors to each unitType's canonical unit.
// Cross-dimension conversions (e.g., volume <-> mass) and culinary size qualifiers
// are NEVER inferred without an explicit per-ingredient override.
const STANDARD_CONVERSIONS = Object.freeze({
  mass: Object.freeze({
    mg: 0.001,
    g: 1,
    kg: 1000,
    oz: 28.3495,
    lb: 453.592,
  }),
  volume: Object.freeze({
    ml: 1,
    l: 1000,
    tsp: 5,
    tbsp: 15,
    cup: 240,
  }),
  count: Object.freeze({
    piece: 1,
    whole: 1,
  }),
});

const normalizeUnit = (unit) => {
  if (typeof unit !== "string") {
    return "";
  }
  return unit.trim().toLowerCase().replace(/\s+/g, " ");
};

const isPositiveFiniteNumber = (value) =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

const getOverrideEntries = (unitConversions) => {
  if (unitConversions === null || unitConversions === undefined) {
    return [];
  }
  if (unitConversions instanceof Map) {
    return [...unitConversions.entries()];
  }
  if (typeof unitConversions === "object" && !Array.isArray(unitConversions)) {
    return Object.entries(unitConversions);
  }
  return null;
};

const findStandardDimensionForUnit = (normalizedUnit) => {
  for (const unitType of UNIT_TYPES) {
    if (Object.hasOwn(STANDARD_CONVERSIONS[unitType], normalizedUnit)) {
      return unitType;
    }
  }
  return null;
};

const validateIngredientUnitContext = (ingredient) => {
  if (!ingredient || typeof ingredient !== "object") {
    return {
      ok: false,
      reason: "invalid_unit_context",
      message: "Ingredient unit context is required.",
    };
  }

  const unitType = normalizeUnit(ingredient.unitType);
  const canonicalUnit = normalizeUnit(ingredient.canonicalUnit);

  if (!UNIT_TYPES.includes(unitType)) {
    return {
      ok: false,
      reason: "invalid_unit_type",
      message: `Unsupported unitType "${ingredient.unitType}".`,
    };
  }

  const expectedCanonical = CANONICAL_UNIT_BY_TYPE[unitType];
  if (canonicalUnit !== expectedCanonical) {
    return {
      ok: false,
      reason: "incompatible_canonical_unit",
      message: `unitType "${unitType}" requires canonicalUnit "${expectedCanonical}".`,
    };
  }

  return { ok: true, unitType, canonicalUnit };
};

const resolveUnitFactor = (unit, ingredient) => {
  const ctx = validateIngredientUnitContext(ingredient);
  if (!ctx.ok) {
    return ctx;
  }

  const normalized = normalizeUnit(unit);
  if (!normalized) {
    return {
      ok: false,
      reason: "invalid_unit",
      message: "Unit must be a non-empty string.",
    };
  }

  const overrideEntries = getOverrideEntries(ingredient.unitConversions);
  if (overrideEntries === null) {
    return {
      ok: false,
      reason: "invalid_conversion_map",
      message: "unitConversions must be a Map or plain object.",
    };
  }

  // Check explicit per-ingredient overrides first (so e.g. rice can override cup -> 185g).
  for (const [rawKey, factor] of overrideEntries) {
    if (normalizeUnit(rawKey) === normalized) {
      if (!isPositiveFiniteNumber(factor)) {
        return {
          ok: false,
          reason: "invalid_conversion_factor",
          message: `Conversion factor for unit "${normalized}" must be a positive finite number.`,
        };
      }
      if (normalized === ctx.canonicalUnit && factor !== 1) {
        return {
          ok: false,
          reason: "invalid_canonical_override",
          message: `Canonical unit "${ctx.canonicalUnit}" must have a conversion factor of 1.`,
        };
      }
      return {
        ok: true,
        unit: normalized,
        factor,
        source: normalized === ctx.canonicalUnit ? "canonical" : "override",
        unitType: ctx.unitType,
        canonicalUnit: ctx.canonicalUnit,
      };
    }
  }

  if (normalized === ctx.canonicalUnit) {
    return {
      ok: true,
      unit: normalized,
      factor: 1,
      source: "canonical",
      unitType: ctx.unitType,
      canonicalUnit: ctx.canonicalUnit,
    };
  }

  const sameDimTable = STANDARD_CONVERSIONS[ctx.unitType];
  if (Object.hasOwn(sameDimTable, normalized)) {
    return {
      ok: true,
      unit: normalized,
      factor: sameDimTable[normalized],
      source: "standard",
      unitType: ctx.unitType,
      canonicalUnit: ctx.canonicalUnit,
    };
  }

  const otherDimension = findStandardDimensionForUnit(normalized);
  if (otherDimension && otherDimension !== ctx.unitType) {
    return {
      ok: false,
      reason: "incompatible_dimension",
      message: `Unit "${normalized}" (${otherDimension}) is incompatible with unitType "${ctx.unitType}" without an explicit conversion override.`,
    };
  }

  return {
    ok: false,
    reason: "unknown_unit",
    message: `Unit "${normalized}" is not supported for this ingredient.`,
  };
};

const isSupportedUnit = (unit, ingredient) =>
  resolveUnitFactor(unit, ingredient).ok;

const getSupportedUnits = (ingredient) => {
  const ctx = validateIngredientUnitContext(ingredient);
  if (!ctx.ok) {
    return [];
  }

  const units = new Set([
    ctx.canonicalUnit,
    ...Object.keys(STANDARD_CONVERSIONS[ctx.unitType]),
  ]);

  const overrideEntries = getOverrideEntries(ingredient.unitConversions);
  if (overrideEntries) {
    for (const [rawKey, factor] of overrideEntries) {
      const normalized = normalizeUnit(rawKey);
      if (
        normalized &&
        isPositiveFiniteNumber(factor) &&
        (normalized !== ctx.canonicalUnit || factor === 1)
      ) {
        units.add(normalized);
      }
    }
  }

  return [...units].sort();
};

const convertToCanonical = (quantity, unit, ingredient) => {
  if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity < 0) {
    return {
      ok: false,
      reason: "invalid_quantity",
      message: "Quantity must be a non-negative finite number.",
    };
  }

  const resolved = resolveUnitFactor(unit, ingredient);
  if (!resolved.ok) {
    return resolved;
  }

  return {
    ok: true,
    value: quantity * resolved.factor,
    unit: resolved.canonicalUnit,
    factor: resolved.factor,
    source: resolved.source,
    unitType: resolved.unitType,
    canonicalUnit: resolved.canonicalUnit,
  };
};

const convertUnit = (quantity, fromUnit, toUnit, ingredient) => {
  const fromResult = convertToCanonical(quantity, fromUnit, ingredient);
  if (!fromResult.ok) {
    return fromResult;
  }

  const toResolved = resolveUnitFactor(toUnit, ingredient);
  if (!toResolved.ok) {
    return toResolved;
  }

  const normalizedFrom = normalizeUnit(fromUnit);
  const normalizedTo = normalizeUnit(toUnit);
  const value =
    normalizedFrom === normalizedTo
      ? quantity
      : fromResult.value / toResolved.factor;

  return {
    ok: true,
    value,
    unit: normalizedTo,
    canonicalValue: fromResult.value,
    canonicalUnit: fromResult.canonicalUnit,
    fromSource: fromResult.source,
    toSource: toResolved.source,
  };
};

module.exports = {
  UNIT_TYPES,
  CANONICAL_UNIT_BY_TYPE,
  CANONICAL_UNITS,
  STANDARD_CONVERSIONS,
  normalizeUnit,
  resolveUnitFactor,
  isSupportedUnit,
  getSupportedUnits,
  convertToCanonical,
  convertUnit,
};
