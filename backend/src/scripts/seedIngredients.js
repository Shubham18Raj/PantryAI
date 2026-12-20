const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const mongoose = require("mongoose");
const { z } = require("zod");

const Ingredient = require("../models/Ingredient");
const {
  UNIT_TYPES,
  CANONICAL_UNIT_BY_TYPE,
  CANONICAL_UNITS,
  normalizeUnit,
  isSupportedUnit,
} = require("../utils/unitConversion");
const {
  parseCliArgs,
  parseMongoTarget,
  assertSafeSeedTarget,
} = require("./seedRecipes");

const DEFAULT_INGREDIENT_SEED_FILE = path.resolve(
  __dirname,
  "../data/ingredients.seed.json"
);

const INGREDIENT_CATEGORIES = Ingredient.schema.path("category")?.enumValues;

if (!Array.isArray(INGREDIENT_CATEGORIES) || INGREDIENT_CATEGORIES.length === 0) {
  throw new Error(
    "Unable to load category enum values from Ingredient.category schema."
  );
}

const normalizeIngredientName = (value) =>
  value.trim().toLowerCase().replace(/\s+/g, " ");

const dedupe = (items) => [...new Set(items)];

const seedIngredientSchema = z
  .strictObject({
    name: z
      .string({ error: "Ingredient name is required." })
      .trim()
      .min(1, "Ingredient name cannot be empty.")
      .max(80, "Ingredient name cannot exceed 80 characters."),
    normalizedName: z
      .string({ error: "normalizedName must be a string." })
      .transform(normalizeIngredientName)
      .pipe(
        z
          .string()
          .min(1, "normalizedName cannot be empty.")
          .max(80, "normalizedName cannot exceed 80 characters.")
      )
      .optional(),
    category: z
      .string({ error: "Ingredient category is required." })
      .trim()
      .toLowerCase()
      .pipe(
        z.enum(INGREDIENT_CATEGORIES, {
          error: "Invalid ingredient category.",
        })
      ),
    aliases: z
      .array(
        z
          .string({ error: "Each alias must be a string." })
          .transform(normalizeIngredientName)
          .pipe(
            z
              .string()
              .min(1, "Each alias must be non-empty.")
              .max(80, "Each alias cannot exceed 80 characters.")
          ),
        { error: "aliases must be an array." }
      )
      .transform(dedupe)
      .refine(
        (items) => items.length <= 30,
        "aliases cannot contain more than 30 unique entries."
      )
      .default([]),
    unitType: z
      .string({ error: "unitType is required." })
      .trim()
      .toLowerCase()
      .pipe(z.enum(UNIT_TYPES, { error: "Invalid unitType." })),
    canonicalUnit: z
      .string({ error: "canonicalUnit is required." })
      .trim()
      .toLowerCase()
      .pipe(z.enum(CANONICAL_UNITS, { error: "Invalid canonicalUnit." })),
    defaultUnit: z
      .string({ error: "defaultUnit is required." })
      .transform(normalizeUnit)
      .pipe(
        z
          .string()
          .min(1, "defaultUnit cannot be empty.")
          .max(30, "defaultUnit cannot exceed 30 characters.")
      ),
    unitConversions: z
      .record(z.string(), z.number().finite().positive())
      .default({})
      .transform((obj) => {
        const normalized = {};
        for (const [rawKey, factor] of Object.entries(obj)) {
          normalized[normalizeUnit(rawKey)] = factor;
        }
        return normalized;
      }),
    allergens: z
      .array(
        z
          .string({ error: "Each allergen must be a string." })
          .transform(normalizeIngredientName)
          .pipe(
            z
              .string()
              .min(2, "Each allergen must be at least 2 characters.")
              .max(40, "Each allergen cannot exceed 40 characters.")
          ),
        { error: "allergens must be an array." }
      )
      .transform(dedupe)
      .refine(
        (items) => items.length <= 20,
        "allergens cannot contain more than 20 unique entries."
      )
      .default([]),
  })
  .transform((data) => ({
    ...data,
    normalizedName: data.normalizedName ?? normalizeIngredientName(data.name),
  }))
  .superRefine((data, ctx) => {
    const expectedCanonical = CANONICAL_UNIT_BY_TYPE[data.unitType];
    if (data.canonicalUnit !== expectedCanonical) {
      ctx.addIssue({
        code: "custom",
        path: ["canonicalUnit"],
        message: `unitType "${data.unitType}" requires canonicalUnit "${expectedCanonical}".`,
      });
    }

    const conversionEntries = Object.entries(data.unitConversions);
    if (conversionEntries.length > 25) {
      ctx.addIssue({
        code: "custom",
        path: ["unitConversions"],
        message: "unitConversions cannot contain more than 25 entries.",
      });
    }

    for (const [key, factor] of conversionEntries) {
      if (key.length < 1 || key.length > 30) {
        ctx.addIssue({
          code: "custom",
          path: ["unitConversions", key],
          message: "Unit conversion key must be between 1 and 30 characters.",
        });
      }
      if (key === expectedCanonical && factor !== 1) {
        ctx.addIssue({
          code: "custom",
          path: ["unitConversions", key],
          message: `Canonical unit "${expectedCanonical}" must have conversion factor 1.`,
        });
      }
    }

    if (
      data.canonicalUnit === expectedCanonical &&
      !isSupportedUnit(data.defaultUnit, data)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["defaultUnit"],
        message:
          "defaultUnit must be compatible with unitType or defined in unitConversions.",
      });
    }

    if (data.aliases.includes(data.normalizedName)) {
      ctx.addIssue({
        code: "custom",
        path: ["aliases"],
        message: `Alias cannot duplicate the ingredient's own normalizedName "${data.normalizedName}".`,
      });
    }
  });

const loadIngredientSeedFile = (filePath = DEFAULT_INGREDIENT_SEED_FILE) => {
  const rawText = fs.readFileSync(filePath, "utf8");
  return JSON.parse(rawText);
};

const validateIngredientSeedDataset = (rawRecords) => {
  if (!Array.isArray(rawRecords) || rawRecords.length === 0) {
    throw new Error("Ingredient seed dataset must be a non-empty JSON array.");
  }

  const validated = [];
  const errors = [];
  const normalizedOwner = new Map();
  const aliasOwner = new Map();

  rawRecords.forEach((record, index) => {
    const result = seedIngredientSchema.safeParse(record);
    if (!result.success) {
      const details = result.error.issues
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; ");
      errors.push(`Record ${index}: ${details}`);
      return;
    }

    const item = result.data;

    if (normalizedOwner.has(item.normalizedName)) {
      errors.push(
        `Record ${index}: duplicate normalizedName "${item.normalizedName}".`
      );
      return;
    }

    normalizedOwner.set(item.normalizedName, item.normalizedName);
    validated.push(item);
  });

  // Check alias conflicts across all validated records
  for (const item of validated) {
    for (const alias of item.aliases) {
      if (normalizedOwner.has(alias) && normalizedOwner.get(alias) !== item.normalizedName) {
        errors.push(
          `Ingredient "${item.normalizedName}": alias "${alias}" conflicts with existing normalizedName "${normalizedOwner.get(alias)}".`
        );
      } else if (aliasOwner.has(alias) && aliasOwner.get(alias) !== item.normalizedName) {
        errors.push(
          `Ingredient "${item.normalizedName}": alias "${alias}" duplicates alias already used by "${aliasOwner.get(alias)}".`
        );
      } else {
        aliasOwner.set(alias, item.normalizedName);
      }
    }
  }

  if (errors.length > 0) {
    throw new Error(
      `Ingredient seed dataset validation failed:\n  - ${errors.join("\n  - ")}`
    );
  }

  return validated;
};

const normalizeConversionObjectForCompare = (unitConversions) => {
  const entries =
    unitConversions instanceof Map
      ? [...unitConversions.entries()]
      : unitConversions && typeof unitConversions === "object"
        ? Object.entries(unitConversions)
        : [];

  return Object.fromEntries(
    entries
      .map(([k, v]) => [normalizeUnit(k), v])
      .sort(([a], [b]) => a.localeCompare(b))
  );
};

const canonicalizeIngredientFields = (doc) => ({
  name: doc.name,
  normalizedName: doc.normalizedName,
  category: doc.category,
  aliases: Array.isArray(doc.aliases) ? [...doc.aliases] : [],
  unitType: doc.unitType,
  canonicalUnit: doc.canonicalUnit,
  defaultUnit: doc.defaultUnit,
  unitConversions: normalizeConversionObjectForCompare(doc.unitConversions),
  allergens: Array.isArray(doc.allergens) ? [...doc.allergens] : [],
});

const classifyIngredientSeedPlan = (validatedRecords, existingDocs) => {
  const existingByName = new Map(
    existingDocs.map((doc) => [doc.normalizedName, doc])
  );
  const existingByAlias = new Map();
  for (const doc of existingDocs) {
    if (Array.isArray(doc.aliases)) {
      for (const alias of doc.aliases) {
        if (!existingByAlias.has(alias)) {
          existingByAlias.set(alias, []);
        }
        existingByAlias.get(alias).push(doc.normalizedName);
      }
    }
  }

  const toInsert = [];
  const toUpdate = [];
  const unchanged = [];
  const conflicts = [];

  for (const record of validatedRecords) {
    const existing = existingByName.get(record.normalizedName);

    // Check alias collisions against DIFFERENT existing DB records
    let aliasConflict = null;
    for (const alias of record.aliases) {
      const nameCollision = existingByName.get(alias);
      if (nameCollision && nameCollision.normalizedName !== record.normalizedName) {
        aliasConflict = `alias "${alias}" matches existing ingredient "${nameCollision.normalizedName}"`;
        break;
      }
      const otherAliasOwners = (existingByAlias.get(alias) || []).filter(
        (owner) => owner !== record.normalizedName
      );
      if (otherAliasOwners.length > 0) {
        aliasConflict = `alias "${alias}" already assigned to "${otherAliasOwners[0]}"`;
        break;
      }
    }

    if (!aliasConflict) {
      const ownersUsingOurName = (
        existingByAlias.get(record.normalizedName) || []
      ).filter((owner) => owner !== record.normalizedName);
      if (ownersUsingOurName.length > 0) {
        aliasConflict = `normalizedName "${record.normalizedName}" is already used as alias by "${ownersUsingOurName[0]}"`;
      }
    }

    if (aliasConflict) {
      conflicts.push({
        normalizedName: record.normalizedName,
        reason: aliasConflict,
      });
      continue;
    }

    if (!existing) {
      toInsert.push(record);
      continue;
    }

    if (
      isDeepStrictEqual(
        canonicalizeIngredientFields(record),
        canonicalizeIngredientFields(existing)
      )
    ) {
      unchanged.push(record.normalizedName);
      continue;
    }

    // Fail closed: never assume a missing isCurated field means a record is curated.
    if (existing.isCurated === true) {
      toUpdate.push(record);
    } else {
      conflicts.push({
        normalizedName: record.normalizedName,
        reason:
          existing.isCurated === false
            ? "non_curated_conflict"
            : "unverified_existing_record_conflict",
      });
    }
  }

  return { toInsert, toUpdate, unchanged, conflicts };
};

const buildIngredientBulkOps = (plan, now = new Date()) => {
  const ops = [];

  for (const record of plan.toInsert) {
    ops.push({
      updateOne: {
        // Insert-only: $setOnInsert ensures a concurrently inserted document is never overwritten.
        filter: { normalizedName: record.normalizedName },
        update: {
          $setOnInsert: { ...record, createdAt: now, updatedAt: now },
        },
        upsert: true,
      },
    });
  }

  for (const record of plan.toUpdate) {
    const { normalizedName, ...mutableFields } = record;
    ops.push({
      updateOne: {
        // Strict curated-only filter (never $ne: false, which matches missing fields).
        filter: { normalizedName, isCurated: true },
        update: {
          $set: { ...mutableFields, updatedAt: now },
        },
        upsert: false,
      },
    });
  }

  return ops;
};

const seedIngredients = async ({
  model,
  records,
  dryRun = false,
  now = new Date(),
}) => {
  const validated = validateIngredientSeedDataset(records);
  const allTerms = [
    ...new Set(
      validated.flatMap((record) => [record.normalizedName, ...record.aliases])
    ),
  ];

  // Preflight every normalizedName and alias before issuing any write.
  const existingDocs = await model
    .find({
      $or: [
        { normalizedName: { $in: allTerms } },
        { aliases: { $in: allTerms } },
      ],
    })
    .lean();

  const plan = classifyIngredientSeedPlan(validated, existingDocs);

  if (plan.conflicts.length > 0) {
    const details = plan.conflicts
      .map((c) => `${c.normalizedName} (${c.reason})`)
      .join(", ");
    throw new Error(
      `Ingredient seed aborted before writing: conflict(s) detected for ${details}`
    );
  }

  if (dryRun) {
    return {
      dryRun: true,
      validated: validated.length,
      wouldInsert: plan.toInsert.length,
      wouldUpdate: plan.toUpdate.length,
      unchanged: plan.unchanged.length,
      conflicts: 0,
      inserted: 0,
      updated: 0,
    };
  }

  const ops = buildIngredientBulkOps(plan, now);
  if (ops.length === 0) {
    return {
      dryRun: false,
      validated: validated.length,
      wouldInsert: 0,
      wouldUpdate: 0,
      unchanged: plan.unchanged.length,
      conflicts: 0,
      inserted: 0,
      updated: 0,
    };
  }

  const bulkResult = await model.bulkWrite(ops, {
    ordered: true,
    timestamps: false,
  });

  return {
    dryRun: false,
    validated: validated.length,
    wouldInsert: plan.toInsert.length,
    wouldUpdate: plan.toUpdate.length,
    unchanged: plan.unchanged.length,
    conflicts: 0,
    inserted: bulkResult.upsertedCount ?? 0,
    updated: bulkResult.modifiedCount ?? 0,
  };
};

async function main() {
  let connected = false;

  try {
    const { dryRun } = parseCliArgs(process.argv.slice(2));

    require("dotenv").config({
      path: path.resolve(__dirname, "../../.env"),
      quiet: true,
    });

    const config = require("../config/env");
    const { expectedDbName } = assertSafeSeedTarget(config);

    // Validate the entire dataset before connecting to MongoDB.
    const rawRecords = loadIngredientSeedFile(DEFAULT_INGREDIENT_SEED_FILE);
    const validatedRecords = validateIngredientSeedDataset(rawRecords);

    const { connectDB } = require("../config/db");
    const connection = await connectDB();
    connected = true;

    const actualDbName = connection.connection.name;
    if (actualDbName !== expectedDbName) {
      throw new Error(
        `Refusing to seed ingredients: connected database "${actualDbName}" does not match expected "${expectedDbName}".`
      );
    }

    const summary = await seedIngredients({
      model: Ingredient,
      records: validatedRecords,
      dryRun,
    });

    if (summary.dryRun) {
      console.log(
        `Ingredient seed dry-run complete (database: ${actualDbName}): validated=${summary.validated} wouldInsert=${summary.wouldInsert} wouldUpdate=${summary.wouldUpdate} unchanged=${summary.unchanged} conflicts=${summary.conflicts}`
      );
    } else {
      console.log(
        `Ingredient seed complete (database: ${actualDbName}): validated=${summary.validated} inserted=${summary.inserted} updated=${summary.updated} unchanged=${summary.unchanged} conflicts=${summary.conflicts}`
      );
    }
  } catch (error) {
    console.error("Ingredient seed failed:", error.message || error.name);
    process.exitCode = 1;
  } finally {
    if (connected) {
      await mongoose.disconnect().catch(() => {});
    }
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  DEFAULT_INGREDIENT_SEED_FILE,
  seedIngredientSchema,
  parseCliArgs,
  parseMongoTarget,
  assertSafeSeedTarget,
  loadIngredientSeedFile,
  validateIngredientSeedDataset,
  canonicalizeIngredientFields,
  classifyIngredientSeedPlan,
  buildIngredientBulkOps,
  seedIngredients,
};
