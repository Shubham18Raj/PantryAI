const User = require("../models/User");
const Session = require("../models/Session");
const PantryItem = require("../models/PantryItem");
const MealPlan = require("../models/MealPlan");
const Favorite = require("../models/Favorite");
const Review = require("../models/Review");
const {
  withUserSessionLock,
  assertLockOwned,
} = require("./refreshTokenService");

const DEFAULT_SWEEP_OLDER_THAN_MS = 5 * 60 * 1000; // 5 minutes
const DEFAULT_SWEEP_BATCH_SIZE = 50;

// Ordered cleanup steps tied strictly to verified Mongoose models and their
// confirmed ownership fields. Future feature models should be registered here
// only after their schemas and ownership fields exist and are verified.
const DEPENDENT_CLEANUP_STEPS = Object.freeze([
  Object.freeze({
    name: "sessions",
    deleteByUserId: (userId) => Session.deleteMany({ userId }),
  }),
  Object.freeze({
    name: "pantryitems",
    deleteByUserId: (userId) => PantryItem.deleteMany({ userId }),
  }),
  Object.freeze({
    name: "mealplans",
    deleteByUserId: (userId) => MealPlan.deleteMany({ userId }),
  }),
  Object.freeze({
    name: "favorites",
    deleteByUserId: (userId) => Favorite.deleteMany({ userId }),
  }),
  Object.freeze({
    name: "reviews",
    deleteByUserId: (userId) => Review.deleteMany({ userId }),
  }),
]);

// Prevents overlapping recovery sweeps inside the same Node process.
let activeRecoverySweepPromise = null;

async function cleanupDeletingAccountUnderLock(userId, lock) {
  await assertLockOwned(lock);

  const deletingUser = await User.findOne({
    _id: userId,
    accountStatus: "deleting",
  })
    .select("_id")
    .lean();

  if (!deletingUser) {
    const existingAny = await User.exists({ _id: userId });
    if (existingAny) {
      return { status: "refused_not_deleting" };
    }
    return { status: "already_deleted" };
  }

  for (const step of DEPENDENT_CLEANUP_STEPS) {
    await assertLockOwned(lock);
    await step.deleteByUserId(userId);
  }

  await assertLockOwned(lock);
  await User.deleteOne({ _id: userId, accountStatus: "deleting" });

  return { status: "deleted" };
}

async function cleanupDeletingAccount(userId) {
  return withUserSessionLock(userId, (lock) =>
    cleanupDeletingAccountUnderLock(userId, lock)
  );
}

async function deleteAccountAndData(userId, verifiedPasswordHash) {
  return withUserSessionLock(userId, async (lock) => {
    const now = new Date();

    await assertLockOwned(lock);

    const user = await User.findById(userId)
      .select("accountStatus +passwordHash")
      .lean();

    if (
      !user ||
      user.accountStatus !== "active" ||
      user.passwordHash !== verifiedPasswordHash
    ) {
      return { status: "invalid_credentials" };
    }

    await assertLockOwned(lock);

    const locked = await User.updateOne(
      {
        _id: userId,
        accountStatus: "active",
        passwordHash: verifiedPasswordHash,
      },
      {
        $set: {
          accountStatus: "deleting",
          deletionStartedAt: now,
        },
      }
    );

    if (locked.modifiedCount !== 1) {
      return { status: "invalid_credentials" };
    }

    try {
      const cleanupResult = await cleanupDeletingAccountUnderLock(userId, lock);
      return { status: "deleted", cleanupStatus: cleanupResult.status };
    } catch (error) {
      // Account is now locked in accountStatus: "deleting" for retry recovery
      if (error && typeof error === "object") {
        error.deletionLocked = true;
      }
      throw error;
    }
  });
}

async function executeRecoverySweep({ olderThanMs, batchSize }) {
  const cutoff = new Date(Date.now() - olderThanMs);

  const candidates = await User.find({
    accountStatus: "deleting",
    deletionStartedAt: { $lte: cutoff },
  })
    .sort({ deletionStartedAt: 1 })
    .limit(batchSize)
    .select("_id")
    .lean();

  const summary = {
    skipped: false,
    processed: candidates.length,
    deleted: 0,
    alreadyDeleted: 0,
    refused: 0,
    failed: 0,
  };

  for (const candidate of candidates) {
    try {
      const outcome = await cleanupDeletingAccount(candidate._id);
      if (outcome.status === "deleted") {
        summary.deleted += 1;
      } else if (outcome.status === "already_deleted") {
        summary.alreadyDeleted += 1;
      } else {
        summary.refused += 1;
      }
    } catch (error) {
      summary.failed += 1;
      console.error(
        "[Cleanup] Recovery sweep failed for a deleting account:",
        error && error.code ? error.code : error && error.name
      );
    }
  }

  return summary;
}

async function runDeletingAccountRecoverySweep({
  olderThanMs = DEFAULT_SWEEP_OLDER_THAN_MS,
  batchSize = DEFAULT_SWEEP_BATCH_SIZE,
} = {}) {
  if (activeRecoverySweepPromise) {
    return {
      skipped: true,
      reason: "sweep_in_progress",
      processed: 0,
      deleted: 0,
      alreadyDeleted: 0,
      refused: 0,
      failed: 0,
    };
  }

  activeRecoverySweepPromise = executeRecoverySweep({
    olderThanMs,
    batchSize,
  });

  try {
    return await activeRecoverySweepPromise;
  } finally {
    activeRecoverySweepPromise = null;
  }
}

module.exports = {
  DEPENDENT_CLEANUP_STEPS,
  DEFAULT_SWEEP_OLDER_THAN_MS,
  DEFAULT_SWEEP_BATCH_SIZE,
  cleanupDeletingAccountUnderLock,
  cleanupDeletingAccount,
  deleteAccountAndData,
  runDeletingAccountRecoverySweep,
};
