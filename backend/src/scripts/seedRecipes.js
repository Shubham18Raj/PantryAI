const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const mongoose = require("mongoose");

const { seedRecipeSchema } = require("../validators/recipeValidators");

const DEFAULT_SEED_FILE = path.resolve(__dirname, "../data/recipes.seed.json");
const ALLOWED_DB_NAMES = Object.freeze({
  development: "pantryai",
  test: "pantryai_test",
});
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

const parseCliArgs = (argv = []) => {
  let dryRun = false;

  for (const arg of argv) {
    if (arg === "--dry-run") {
      dryRun = true;
    } else {
      throw new Error(
        `Unsupported argument "${arg}". Only --dry-run is accepted.`
      );
    }
  }

  return { dryRun };
};

const loadSeedFile = (filePath = DEFAULT_SEED_FILE) => {
  const rawText = fs.readFileSync(filePath, "utf8");
  return JSON.parse(rawText);
};

const validateSeedDataset = (rawRecords) => {
  if (!Array.isArray(rawRecords) || rawRecords.length === 0) {
    throw new Error("Seed dataset must be a non-empty JSON array.");
  }

  const validated = [];
  const seenSlugs = new Set();
  const errors = [];

  rawRecords.forEach((record, index) => {
    const result = seedRecipeSchema.safeParse(record);
    if (!result.success) {
      const details = result.error.issues
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; ");
      errors.push(`Record ${index}: ${details}`);
      return;
    }

    if (seenSlugs.has(result.data.slug)) {
      errors.push(`Record ${index}: duplicate slug "${result.data.slug}".`);
      return;
    }

    seenSlugs.add(result.data.slug);
    validated.push(result.data);
  });

  if (errors.length > 0) {
    throw new Error(
      `Seed dataset validation failed:\n  - ${errors.join("\n  - ")}`
    );
  }

  return validated;
};

const extractHostsFromMongoAuthority = (uri) => {
  const match = uri.match(/^mongodb:\/\/(?:[^@/]+@)?([^/?#]+)/i);
  if (!match) {
    return null;
  }

  return match[1].split(",").map((entry) => {
    const trimmed = entry.trim();
    if (trimmed.startsWith("[")) {
      const closingBracket = trimmed.indexOf("]");
      return closingBracket === -1
        ? trimmed
        : trimmed.slice(0, closingBracket + 1).toLowerCase();
    }
    const colonIndex = trimmed.lastIndexOf(":");
    return (colonIndex === -1 ? trimmed : trimmed.slice(0, colonIndex)).toLowerCase();
  });
};

const parseMongoTarget = (uri) => {
  if (typeof uri !== "string" || uri.trim().length === 0) {
    throw new Error("Database URI is missing or invalid.");
  }

  const trimmed = uri.trim();
  if (/^mongodb\+srv:\/\//i.test(trimmed)) {
    throw new Error(
      "Refusing to seed recipes using mongodb+srv:// remote connection string."
    );
  }

  if (!/^mongodb:\/\//i.test(trimmed)) {
    throw new Error("Refusing to seed recipes: unsupported database protocol.");
  }

  const hosts = extractHostsFromMongoAuthority(trimmed);
  if (!hosts || hosts.length === 0) {
    throw new Error("Refusing to seed recipes: unable to determine database host.");
  }

  // Extract database name without logging or returning credentials/URI.
  const withoutScheme = trimmed.slice("mongodb://".length);
  const pathStart = withoutScheme.indexOf("/");
  if (pathStart === -1) {
    throw new Error("Refusing to seed recipes: database name is missing from URI.");
  }

  const pathPart = withoutScheme.slice(pathStart + 1).split(/[?#]/)[0];
  let dbName;
  try {
    dbName = decodeURIComponent(pathPart);
  } catch {
    throw new Error("Refusing to seed recipes: malformed database name in URI.");
  }

  if (!dbName || dbName.includes("/")) {
    throw new Error("Refusing to seed recipes: invalid database name in URI.");
  }

  return { dbName, hosts };
};

const assertSafeSeedTarget = ({ nodeEnv, mongodbUri, mongodbTestUri }) => {
  if (nodeEnv === "production") {
    throw new Error("Refusing to seed recipes in production environment.");
  }

  const expectedDbName = ALLOWED_DB_NAMES[nodeEnv];
  if (!expectedDbName) {
    throw new Error(
      `Refusing to seed recipes for unsupported NODE_ENV "${nodeEnv}".`
    );
  }

  const targetUri = nodeEnv === "test" ? mongodbTestUri : mongodbUri;
  const { dbName, hosts } = parseMongoTarget(targetUri);

  if (!hosts.every((host) => LOOPBACK_HOSTS.has(host))) {
    throw new Error(
      "Refusing to seed recipes against a non-local database host."
    );
  }

  if (dbName !== expectedDbName) {
    throw new Error(
      `Refusing to seed recipes: expected database "${expectedDbName}" for NODE_ENV="${nodeEnv}", received "${dbName}".`
    );
  }

  return { expectedDbName, targetUri };
};

const normalizeOptionalId = (value) => {
  if (value === null || value === undefined) {
    return null;
  }
  return String(value);
};

const canonicalizeRecipeFields = (doc) => {
  const nutrition = doc.nutrition
    ? {
        perServing: doc.nutrition.perServing ?? true,
        calories: doc.nutrition.calories ?? null,
        protein: doc.nutrition.protein ?? null,
        carbohydrates: doc.nutrition.carbohydrates ?? null,
        fat: doc.nutrition.fat ?? null,
        source: doc.nutrition.source ?? null,
      }
    : null;

  const source = doc.source
    ? {
        name: doc.source.name ?? null,
        url: doc.source.url ?? null,
        license: doc.source.license ?? null,
        attribution: doc.source.attribution ?? null,
      }
    : null;

  return {
    slug: doc.slug,
    name: doc.name,
    description: doc.description,
    category: doc.category ?? null,
    cuisine: doc.cuisine,
    difficulty: doc.difficulty,
    prepTime: doc.prepTime ?? null,
    cookingTime: doc.cookingTime,
    servings: doc.servings,
    dietaryTags: Array.isArray(doc.dietaryTags) ? [...doc.dietaryTags] : [],
    allergens: Array.isArray(doc.allergens) ? [...doc.allergens] : [],
    ingredients: Array.isArray(doc.ingredients)
      ? doc.ingredients.map((item) => ({
          ingredientId: normalizeOptionalId(item.ingredientId),
          name: item.name,
          quantity: item.quantity ?? null,
          unit: item.unit ?? null,
          notes: item.notes ?? null,
          required: item.required ?? true,
        }))
      : [],
    instructions: Array.isArray(doc.instructions) ? [...doc.instructions] : [],
    nutrition,
    imageUrl: doc.imageUrl ?? null,
    source,
    createdBy: normalizeOptionalId(doc.createdBy),
    isCurated: doc.isCurated ?? true,
    isPublished: doc.isPublished ?? true,
  };
};

const classifySeedPlan = (validatedRecords, existingDocs) => {
  const existingBySlug = new Map(existingDocs.map((doc) => [doc.slug, doc]));
  const toInsert = [];
  const toUpdate = [];
  const unchanged = [];
  const conflicts = [];

  for (const record of validatedRecords) {
    const existing = existingBySlug.get(record.slug);
    if (!existing) {
      toInsert.push(record);
      continue;
    }

    if (existing.isCurated !== true) {
      conflicts.push(record.slug);
      continue;
    }

    if (
      isDeepStrictEqual(
        canonicalizeRecipeFields(record),
        canonicalizeRecipeFields(existing)
      )
    ) {
      unchanged.push(record.slug);
    } else {
      toUpdate.push(record);
    }
  }

  return { toInsert, toUpdate, unchanged, conflicts };
};

const buildSeedBulkOps = (plan, now = new Date()) => {
  const ops = [];

  for (const record of plan.toInsert) {
    ops.push({
      updateOne: {
        // Filtering on isCurated: true protects against concurrent non-curated inserts
        filter: { slug: record.slug, isCurated: true },
        update: {
          $set: { ...record, updatedAt: now },
          $setOnInsert: { createdAt: now },
        },
        upsert: true,
      },
    });
  }

  for (const record of plan.toUpdate) {
    const { slug, ...mutableFields } = record;
    ops.push({
      updateOne: {
        // Only update existing curated recipes; preserve _id and createdAt.
        filter: { slug, isCurated: true },
        update: {
          $set: { ...mutableFields, updatedAt: now },
        },
        upsert: false,
      },
    });
  }

  return ops;
};

const seedRecipes = async ({
  model,
  records,
  dryRun = false,
  now = new Date(),
}) => {
  const validated = validateSeedDataset(records);
  const slugs = validated.map((record) => record.slug);

  // Preflight every slug before issuing any writes.
  const existingDocs = await model.find({ slug: { $in: slugs } }).lean();
  const plan = classifySeedPlan(validated, existingDocs);

  if (plan.conflicts.length > 0) {
    throw new Error(
      `Seed aborted before writing: non-curated recipe conflict(s) for slug(s): ${plan.conflicts.join(", ")}`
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
      toInsertSlugs: plan.toInsert.map((r) => r.slug),
      toUpdateSlugs: plan.toUpdate.map((r) => r.slug),
    };
  }

  const ops = buildSeedBulkOps(plan, now);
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
      toInsertSlugs: [],
      toUpdateSlugs: [],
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
    toInsertSlugs: plan.toInsert.map((r) => r.slug),
    toUpdateSlugs: plan.toUpdate.map((r) => r.slug),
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

    // Validate the entire seed dataset before opening a database connection.
    const rawRecords = loadSeedFile(DEFAULT_SEED_FILE);
    const validatedRecords = validateSeedDataset(rawRecords);

    const { connectDB } = require("../config/db");
    const Recipe = require("../models/Recipe");

    const connection = await connectDB();
    connected = true;

    const actualDbName = connection.connection.name;
    if (actualDbName !== expectedDbName) {
      throw new Error(
        `Refusing to seed recipes: connected database "${actualDbName}" does not match expected "${expectedDbName}".`
      );
    }

    const summary = await seedRecipes({
      model: Recipe,
      records: validatedRecords,
      dryRun,
    });

    if (summary.dryRun) {
      console.log(
        `Recipe seed dry-run complete (database: ${actualDbName}): validated=${summary.validated} wouldInsert=${summary.wouldInsert} wouldUpdate=${summary.wouldUpdate} unchanged=${summary.unchanged} conflicts=${summary.conflicts}`
      );
    } else {
      console.log(
        `Recipe seed complete (database: ${actualDbName}): validated=${summary.validated} inserted=${summary.inserted} updated=${summary.updated} unchanged=${summary.unchanged}`
      );
    }
  } catch (error) {
    console.error("Recipe seed failed:", error.message || error.name);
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
  DEFAULT_SEED_FILE,
  ALLOWED_DB_NAMES,
  parseCliArgs,
  loadSeedFile,
  validateSeedDataset,
  parseMongoTarget,
  assertSafeSeedTarget,
  canonicalizeRecipeFields,
  classifySeedPlan,
  buildSeedBulkOps,
  seedRecipes,
};
