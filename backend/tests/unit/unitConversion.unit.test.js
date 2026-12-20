const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  UNIT_TYPES,
  CANONICAL_UNIT_BY_TYPE,
  CANONICAL_UNITS,
  normalizeUnit,
  resolveUnitFactor,
  isSupportedUnit,
  getSupportedUnits,
  convertToCanonical,
  convertUnit,
} = require("../../src/utils/unitConversion");

describe("unitConversion utility", () => {
  const flourMass = { unitType: "mass", canonicalUnit: "g", unitConversions: {} };
  const oilVolume = { unitType: "volume", canonicalUnit: "ml", unitConversions: {} };
  const eggsCount = { unitType: "count", canonicalUnit: "piece", unitConversions: {} };

  it("exposes canonical unitType and canonicalUnit mappings", () => {
    assert.deepEqual([...UNIT_TYPES], ["mass", "volume", "count"]);
    assert.deepEqual(CANONICAL_UNIT_BY_TYPE, {
      mass: "g",
      volume: "ml",
      count: "piece",
    });
    assert.deepEqual([...CANONICAL_UNITS], ["g", "ml", "piece"]);
    assert.equal(normalizeUnit("  TBSP  "), "tbsp");
    assert.equal(normalizeUnit(null), "");
  });

  it("converts all standard mass units deterministically to grams", () => {
    assert.equal(convertToCanonical(500, "mg", flourMass).value, 0.5);
    assert.equal(convertToCanonical(250, "g", flourMass).value, 250);
    assert.equal(convertToCanonical(2, "kg", flourMass).value, 2000);
    assert.equal(convertToCanonical(1, "oz", flourMass).value, 28.3495);
    assert.equal(convertToCanonical(1, "lb", flourMass).value, 453.592);

    const kgToG = convertUnit(1.5, "KG", "g", flourMass);
    assert.equal(kgToG.ok, true);
    assert.equal(kgToG.value, 1500);
    assert.equal(kgToG.unit, "g");
  });

  it("converts all standard volume units deterministically to milliliters", () => {
    assert.equal(convertToCanonical(50, "ml", oilVolume).value, 50);
    assert.equal(convertToCanonical(2, "l", oilVolume).value, 2000);
    assert.equal(convertToCanonical(3, "tsp", oilVolume).value, 15);
    assert.equal(convertToCanonical(2, "tbsp", oilVolume).value, 30);
    assert.equal(convertToCanonical(1, "cup", oilVolume).value, 240);

    const cupToTbsp = convertUnit(1, "cup", "tbsp", oilVolume);
    assert.equal(cupToTbsp.ok, true);
    assert.equal(cupToTbsp.value, 16);
    assert.equal(cupToTbsp.unit, "tbsp");
  });

  it("converts standard count units deterministically to piece", () => {
    const wholeToPiece = convertUnit(4, "whole", "piece", eggsCount);
    assert.equal(wholeToPiece.ok, true);
    assert.equal(wholeToPiece.value, 4);
    assert.equal(wholeToPiece.unit, "piece");
  });

  it("returns exact input quantity when converting a supported unit to itself", () => {
    const same = convertUnit(0.3, "oz", "OZ", flourMass);
    assert.equal(same.ok, true);
    assert.equal(same.value, 0.3);
    assert.equal(same.unit, "oz");
  });

  it("supports explicit per-ingredient conversion overrides from Map or plain object", () => {
    const rice = {
      unitType: "mass",
      canonicalUnit: "g",
      unitConversions: new Map([["cup", 185], ["tbsp", 12]]),
    };

    const riceCup = convertToCanonical(2, "cup", rice);
    assert.equal(riceCup.ok, true);
    assert.equal(riceCup.value, 370);
    assert.equal(riceCup.unit, "g");
    assert.equal(riceCup.source, "override");

    const potato = {
      unitType: "mass",
      canonicalUnit: "g",
      unitConversions: { medium: 150, large: 210 },
    };
    const medToKg = convertUnit(2, "medium", "kg", potato);
    assert.equal(medToKg.ok, true);
    assert.equal(medToKg.value, 0.3);
    assert.equal(medToKg.unit, "kg");
    assert.equal(isSupportedUnit("large", potato), true);
    assert.ok(getSupportedUnits(potato).includes("medium"));
    assert.ok(getSupportedUnits(potato).includes("kg"));
  });

  it("rejects cross-dimension and size conversions without explicit overrides", () => {
    const cupOfFlour = convertToCanonical(1, "cup", flourMass);
    assert.equal(cupOfFlour.ok, false);
    assert.equal(cupOfFlour.reason, "incompatible_dimension");

    const gramsOfOil = convertToCanonical(50, "g", oilVolume);
    assert.equal(gramsOfOil.ok, false);
    assert.equal(gramsOfOil.reason, "incompatible_dimension");

    const mediumPotatoNoOverride = convertToCanonical(2, "medium", flourMass);
    assert.equal(mediumPotatoNoOverride.ok, false);
    assert.equal(mediumPotatoNoOverride.reason, "unknown_unit");

    assert.equal(isSupportedUnit("cup", flourMass), false);
    assert.equal(isSupportedUnit("pinch", oilVolume), false);
  });

  it("rejects unknown units, invalid quantities, mismatched canonicalUnit, and invalid overrides", () => {
    assert.equal(resolveUnitFactor("", flourMass).reason, "invalid_unit");
    assert.equal(resolveUnitFactor("smidgen", flourMass).reason, "unknown_unit");

    assert.equal(convertToCanonical(-1, "g", flourMass).reason, "invalid_quantity");
    assert.equal(
      convertToCanonical(Number.NaN, "g", flourMass).reason,
      "invalid_quantity"
    );
    assert.equal(convertToCanonical(0, "g", flourMass).value, 0);

    assert.equal(
      resolveUnitFactor("g", { unitType: "mass", canonicalUnit: "ml" }).reason,
      "incompatible_canonical_unit"
    );
    assert.equal(
      resolveUnitFactor("g", { unitType: "length", canonicalUnit: "m" }).reason,
      "invalid_unit_type"
    );
    assert.equal(
      resolveUnitFactor("cup", {
        unitType: "mass",
        canonicalUnit: "g",
        unitConversions: { cup: -10 },
      }).reason,
      "invalid_conversion_factor"
    );
    assert.equal(
      resolveUnitFactor("g", {
        unitType: "mass",
        canonicalUnit: "g",
        unitConversions: { g: 2 },
      }).reason,
      "invalid_canonical_override"
    );
    assert.equal(
      convertUnit(1, "g", "ml", flourMass).reason,
      "incompatible_dimension"
    );
  });
});
