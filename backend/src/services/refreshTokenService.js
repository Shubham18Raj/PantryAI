const crypto = require("node:crypto");
const mongoose = require("mongoose");
const User = require("../models/User");
const Session = require("../models/Session");
const SessionLock = require("../models/SessionLock");
const {
  REFRESH_TOKEN_TTL_MS,
  MAX_ACTIVE_SESSIONS,
  generateRefreshToken,
  generateSessionFamilyId,
  isValidRefreshTokenFormat,
  hashRefreshToken,
} = require("../utils/refreshToken");

const LOCK_LEASE_TTL_MS = 5000;
const LOCK_RENEW_INTERVAL_MS = Math.floor(LOCK_LEASE_TTL_MS / 3); // ~1666ms
const LOCK_ACQUIRE_TIMEOUT_MS = 5000;
const LOCK_RETRY_BASE_MS = 10;
const LOCK_RETRY_JITTER_MS = 15;

// NOTE ON STANDALONE MONGODB LIMITATION:
// A lease lock with periodic renewal and pre-mutation ownership verification
// reduces overlapping critical sections across concurrent requests/processes,
// but it CANNOT provide absolute linearizable distributed-lock guarantees.
// Because standalone MongoDB lacks multi-document transactions and session
// documents do not enforce a storage-level monotonic fencing token on every
// write, a worker paused after passing verifyLockOwned() and before its write
// reaches MongoDB can still land one stale write after another worker steals
// the expired lease.

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createLockTimeoutError() {
  const error = new Error("Session service is busy. Please try again.");
  error.statusCode = 503;
  error.code = "SESSION_LOCK_TIMEOUT";
  return error;
}

function createLockLostError() {
  const error = new Error("Session lock ownership was lost. Please try again.");
  error.statusCode = 503;
  error.code = "SESSION_LOCK_LOST";
  return error;
}

function normalizeLockUserId(userId) {
  return userId instanceof mongoose.Types.ObjectId
    ? userId
    : new mongoose.Types.ObjectId(userId);
}

async function acquireUserSessionLock(userId, options = {}) {
  const leaseTtlMs = options.leaseTtlMs ?? LOCK_LEASE_TTL_MS;
  const acquireTimeoutMs = options.acquireTimeoutMs ?? LOCK_ACQUIRE_TIMEOUT_MS;
  const lockId = normalizeLockUserId(userId);
  const ownerId = crypto.randomUUID();
  const deadline = Date.now() + acquireTimeoutMs;

  while (Date.now() < deadline) {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + leaseTtlMs);

    try {
      const acquired = await SessionLock.collection.findOneAndUpdate(
        {
          _id: lockId,
          $or: [{ ownerId: null }, { expiresAt: { $lte: now } }],
        },
        {
          $set: { ownerId, expiresAt },
        },
        {
          upsert: true,
          returnDocument: "after",
        }
      );

      if (acquired && acquired.ownerId === ownerId) {
        return {
          lockId,
          ownerId,
          leaseTtlMs,
          expiresAtMs: expiresAt.getTime(),
          lost: false,
          lossError: null,
          renewalCount: 0,
        };
      }
    } catch (error) {
      // Expected contention when another caller currently holds the lock for userId
      if (!error || error.code !== 11000) {
        throw error;
      }
    }

    const jitter = Math.floor(Math.random() * LOCK_RETRY_JITTER_MS);
    await sleep(LOCK_RETRY_BASE_MS + jitter);
  }

  throw createLockTimeoutError();
}

async function renewUserSessionLock(lock) {
  if (!lock || lock.lost) {
    return false;
  }

  const nowMs = Date.now();
  if (typeof lock.expiresAtMs !== "number" || nowMs >= lock.expiresAtMs) {
    lock.lost = true;
    lock.lossError = lock.lossError || createLockLostError();
    return false;
  }

  const now = new Date(nowMs);
  const nextExpiresAt = new Date(nowMs + lock.leaseTtlMs);

  try {
    const renewed = await SessionLock.collection.findOneAndUpdate(
      {
        _id: lock.lockId,
        ownerId: lock.ownerId,
        expiresAt: { $gt: now },
      },
      {
        $set: { expiresAt: nextExpiresAt },
      },
      {
        returnDocument: "after",
      }
    );

    if (!renewed || renewed.ownerId !== lock.ownerId) {
      lock.lost = true;
      lock.lossError = lock.lossError || createLockLostError();
      return false;
    }

    lock.expiresAtMs = nextExpiresAt.getTime();
    lock.renewalCount += 1;
    return true;
  } catch (error) {
    lock.lost = true;
    lock.lossError = lock.lossError || createLockLostError();
    return false;
  }
}

async function releaseUserSessionLock(userIdOrLock, ownerIdArg) {
  const lockId =
    userIdOrLock && userIdOrLock.lockId
      ? userIdOrLock.lockId
      : normalizeLockUserId(userIdOrLock);
  const ownerId =
    userIdOrLock && userIdOrLock.ownerId ? userIdOrLock.ownerId : ownerIdArg;

  if (!ownerId) {
    return;
  }

  await SessionLock.collection
    .updateOne(
      { _id: lockId, ownerId },
      { $set: { ownerId: null, expiresAt: new Date(0) } }
    )
    .catch(() => {});
}

async function isLockStillOwned(userId, ownerId) {
  const lockId = normalizeLockUserId(userId);
  const held = await SessionLock.collection.findOne(
    { _id: lockId, ownerId, expiresAt: { $gt: new Date() } },
    { projection: { _id: 1 } }
  );
  return Boolean(held);
}

async function assertLockOwned(lock) {
  if (!lock) {
    throw createLockLostError();
  }

  if (lock.lost) {
    throw lock.lossError || createLockLostError();
  }

  if (Date.now() >= lock.expiresAtMs) {
    lock.lost = true;
    lock.lossError = lock.lossError || createLockLostError();
    throw lock.lossError;
  }

  let owned;
  try {
    owned = await isLockStillOwned(lock.lockId, lock.ownerId);
  } catch {
    lock.lost = true;
    lock.lossError = lock.lossError || createLockLostError();
    throw lock.lossError;
  }

  if (!owned) {
    lock.lost = true;
    lock.lossError = lock.lossError || createLockLostError();
    throw lock.lossError;
  }
}

async function withUserSessionLock(userId, operation, options = {}) {
  const leaseTtlMs = options.leaseTtlMs ?? LOCK_LEASE_TTL_MS;
  const renewIntervalMs =
    options.renewIntervalMs ?? Math.max(20, Math.floor(leaseTtlMs / 3));

  const lock = await acquireUserSessionLock(userId, {
    leaseTtlMs,
    acquireTimeoutMs: options.acquireTimeoutMs,
  });

  let stopped = false;
  let inFlightRenewal = null;

  const stopTimer = () => {
    stopped = true;
    clearInterval(timer);
  };

  const timer = setInterval(() => {
    if (stopped || lock.lost || inFlightRenewal) {
      return;
    }

    inFlightRenewal = renewUserSessionLock(lock)
      .then((ok) => {
        if (!ok) {
          stopTimer();
        }
      })
      .finally(() => {
        inFlightRenewal = null;
      });
  }, renewIntervalMs);

  if (typeof timer.unref === "function") {
    timer.unref();
  }

  try {
    const result = await operation(lock);
    if (lock.lost || Date.now() >= lock.expiresAtMs) {
      lock.lost = true;
      lock.lossError = lock.lossError || createLockLostError();
      throw lock.lossError;
    }
    return result;
  } finally {
    stopTimer();
    if (inFlightRenewal) {
      await inFlightRenewal;
    }
    if (!lock.lost) {
      await releaseUserSessionLock(lock);
    }
  }
}

async function enforceActiveSessionLimit(userId, now = new Date(), lock) {
  if (lock) {
    await assertLockOwned(lock);
  }

  // Deterministic oldest-first eviction using (createdAt, tokenHash)
  const activeSessions = await Session.find({
    userId,
    revokedAt: null,
    expiresAt: { $gt: now },
  })
    .sort({ createdAt: 1, tokenHash: 1 })
    .select("_id")
    .lean();

  if (activeSessions.length <= MAX_ACTIVE_SESSIONS) {
    return 0;
  }

  const overflowCount = activeSessions.length - MAX_ACTIVE_SESSIONS;
  const idsToEvict = activeSessions.slice(0, overflowCount).map((s) => s._id);

  if (lock) {
    await assertLockOwned(lock);
  }

  const result = await Session.updateMany(
    { _id: { $in: idsToEvict }, revokedAt: null },
    {
      $set: {
        revokedAt: now,
        revocationReason: "evicted",
      },
    }
  );

  return result.modifiedCount;
}

async function revokeAllActiveSessions(
  userId,
  now = new Date(),
  reason = "reuse_detected",
  lock
) {
  if (lock) {
    await assertLockOwned(lock);
  }

  await Session.updateMany(
    {
      userId,
      revokedAt: null,
      expiresAt: { $gt: now },
    },
    {
      $set: {
        revokedAt: now,
        revocationReason: reason,
      },
    }
  );
}

async function revokeFamilySessions(
  userId,
  familyId,
  now = new Date(),
  reason = "logout",
  lock
) {
  if (lock) {
    await assertLockOwned(lock);
  }

  return Session.updateMany(
    {
      userId,
      familyId,
      revokedAt: null,
      expiresAt: { $gt: now },
    },
    {
      $set: {
        revokedAt: now,
        revocationReason: reason,
      },
    }
  );
}

async function restoreParentIfUnchanged(
  userId,
  parentSessionId,
  childTokenHash,
  expectedFamilyId,
  now,
  lock
) {
  if (lock) {
    await assertLockOwned(lock);
  }

  const activeUser = await User.findOne({
    _id: userId,
    accountStatus: "active",
  })
    .select("_id")
    .lean();
  if (!activeUser) {
    return false;
  }

  if (lock) {
    await assertLockOwned(lock);
  }

  const restored = await Session.updateOne(
    {
      _id: parentSessionId,
      userId,
      familyId: expectedFamilyId,
      revokedAt: { $ne: null },
      revocationReason: "rotated",
      replacedByHash: childTokenHash,
      expiresAt: { $gt: now },
    },
    {
      $set: {
        revokedAt: null,
        revocationReason: null,
        replacedByHash: null,
      },
    }
  );

  return restored.modifiedCount === 1;
}

async function compensateRotationUnderLock({
  userId,
  parentSessionId,
  childSessionId,
  childTokenHash,
  expectedFamilyId,
  expectedChildExpiresAt,
  now,
  lock,
}) {
  await assertLockOwned(lock);

  const activeUser = await User.findOne({
    _id: userId,
    accountStatus: "active",
  })
    .select("_id")
    .lean();
  if (!activeUser) {
    return { rolledBack: false, reason: "inactive_user" };
  }

  const parent = await Session.findById(parentSessionId).lean();
  // Never restore if parent was logged out, evicted, reused, expired, or altered
  if (
    !parent ||
    String(parent.userId) !== String(userId) ||
    parent.revokedAt === null ||
    parent.revokedAt === undefined ||
    parent.revocationReason !== "rotated" ||
    parent.replacedByHash !== childTokenHash ||
    (expectedFamilyId !== undefined && parent.familyId !== expectedFamilyId) ||
    new Date(parent.expiresAt).getTime() <= now.getTime()
  ) {
    return { rolledBack: false, reason: "parent_changed" };
  }

  if (childSessionId) {
    const child = await Session.findById(childSessionId).lean();
    // Never delete a child that is missing, altered, expired, or already revoked
    if (
      !child ||
      String(child.userId) !== String(userId) ||
      child.tokenHash !== childTokenHash ||
      (expectedFamilyId !== undefined && child.familyId !== expectedFamilyId) ||
      (expectedChildExpiresAt !== undefined &&
        new Date(child.expiresAt).getTime() !==
          new Date(expectedChildExpiresAt).getTime()) ||
      child.revokedAt !== null ||
      child.revocationReason !== null ||
      child.replacedByHash !== null ||
      new Date(child.expiresAt).getTime() <= now.getTime()
    ) {
      return { rolledBack: false, reason: "child_changed" };
    }

    await assertLockOwned(lock);

    const deleteFilter = {
      _id: childSessionId,
      userId,
      tokenHash: childTokenHash,
      revokedAt: null,
      revocationReason: null,
      replacedByHash: null,
      expiresAt: { $gt: now },
    };
    if (expectedFamilyId !== undefined) {
      deleteFilter.familyId = expectedFamilyId;
    }
    if (expectedChildExpiresAt !== undefined) {
      deleteFilter.expiresAt = new Date(expectedChildExpiresAt);
    }

    const deleted = await Session.deleteOne(deleteFilter);

    if (deleted.deletedCount !== 1) {
      return { rolledBack: false, reason: "child_changed" };
    }
  }

  await assertLockOwned(lock);

  const parentFilter = {
    _id: parentSessionId,
    userId,
    revokedAt: { $ne: null },
    revocationReason: "rotated",
    replacedByHash: childTokenHash,
    expiresAt: { $gt: now },
  };
  if (expectedFamilyId !== undefined) {
    parentFilter.familyId = expectedFamilyId;
  }

  const restored = await Session.updateOne(parentFilter, {
    $set: {
      revokedAt: null,
      revocationReason: null,
      replacedByHash: null,
    },
  });

  if (restored.modifiedCount !== 1) {
    return { rolledBack: false, reason: "parent_changed" };
  }

  return { rolledBack: true, reason: "restored" };
}

async function rollbackRotation({
  userId,
  parentSessionId,
  childSessionId,
  childTokenHash,
}) {
  if (!userId || !parentSessionId || !childTokenHash) {
    return { rolledBack: false, reason: "invalid_args" };
  }

  try {
    return await withUserSessionLock(userId, async (lock) =>
      compensateRotationUnderLock({
        userId,
        parentSessionId,
        childSessionId,
        childTokenHash,
        now: new Date(),
        lock,
      })
    );
  } catch (error) {
    if (error && error.code === "SESSION_LOCK_LOST") {
      return { rolledBack: false, reason: "lock_lost" };
    }
    if (error && error.code === "SESSION_LOCK_TIMEOUT") {
      return { rolledBack: false, reason: "lock_timeout" };
    }
    throw error;
  }
}

async function createSession(userId, explicitNow, options = {}) {
  const { expectedPasswordHash, expectedTokenVersion } = options;

  return withUserSessionLock(userId, async (lock) => {
    const now = explicitNow || new Date();

    await assertLockOwned(lock);

    const activeUser = await User.findOne({
      _id: userId,
      accountStatus: "active",
    })
      .select("tokenVersion +passwordHash")
      .lean();

    if (
      !activeUser ||
      (expectedPasswordHash !== undefined &&
        activeUser.passwordHash !== expectedPasswordHash) ||
      (expectedTokenVersion !== undefined &&
        (activeUser.tokenVersion ?? 0) !== expectedTokenVersion)
    ) {
      const error = new Error("Unable to create session for inactive account.");
      error.statusCode = 401;
      error.code = "INVALID_CREDENTIALS";
      throw error;
    }

    const token = generateRefreshToken();
    const tokenHash = hashRefreshToken(token);
    const familyId = generateSessionFamilyId();
    const expiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

    await assertLockOwned(lock);

    const session = await Session.create({
      userId,
      tokenHash,
      familyId,
      expiresAt,
      revokedAt: null,
      revocationReason: null,
      replacedByHash: null,
      createdAt: now,
      updatedAt: now,
    });

    try {
      await enforceActiveSessionLimit(userId, now, lock);
    } catch (error) {
      // Never perform stale compensation if lock ownership has been lost
      if (error && error.code === "SESSION_LOCK_LOST") {
        throw error;
      }

      try {
        await assertLockOwned(lock);
        await Session.deleteOne({
          _id: session._id,
          userId,
          tokenHash,
          revokedAt: null,
          revocationReason: null,
          replacedByHash: null,
        });
      } catch (compensationError) {
        console.error(
          "[Auth] Session admission compensation failed:",
          compensationError && compensationError.code
            ? compensationError.code
            : compensationError && compensationError.name
        );
      }

      throw error;
    }

    return {
      sessionId: session._id,
      token,
      tokenHash,
      expiresAt,
      familyId,
    };
  });
}

async function rotateSession(rawToken, explicitNow) {
  if (!isValidRefreshTokenFormat(rawToken)) {
    return { status: "invalid" };
  }

  const checkNow = explicitNow || new Date();
  const presentedHash = hashRefreshToken(rawToken);
  const initial = await Session.findOne({ tokenHash: presentedHash }).lean();

  if (!initial) {
    return { status: "invalid" };
  }

  // Always check expiry BEFORE revocation/reuse detection
  if (new Date(initial.expiresAt).getTime() <= checkNow.getTime()) {
    await Session.deleteOne({
      _id: initial._id,
      expiresAt: { $lte: checkNow },
    });
    return { status: "expired" };
  }

  const initialWasActive =
    initial.revokedAt === null || initial.revokedAt === undefined;

  return withUserSessionLock(initial.userId, async (lock) => {
    const now = explicitNow || new Date();

    await assertLockOwned(lock);

    const current = await Session.findById(initial._id).lean();
    if (!current) {
      return { status: "invalid" };
    }

    if (new Date(current.expiresAt).getTime() <= now.getTime()) {
      await assertLockOwned(lock);
      await Session.deleteOne({
        _id: current._id,
        expiresAt: { $lte: now },
      });
      return { status: "expired" };
    }

    const user = await User.findById(current.userId)
      .select("accountStatus tokenVersion")
      .lean();
    if (!user || user.accountStatus !== "active") {
      return { status: "invalid" };
    }

    if (current.revokedAt !== null && current.revokedAt !== undefined) {
      // Evicted overflow session never triggers reuse detection
      if (current.revocationReason === "evicted") {
        return { status: "invalid" };
      }

      // If token was active when this refresh request began, and became revoked
      // with reason "logout" while waiting for the lock, this is an ordinary
      // concurrent refresh+logout race—do not revoke unrelated devices.
      if (initialWasActive && current.revocationReason === "logout") {
        return { status: "invalid" };
      }

      // Sequential replay of any unexpired revoked token (rotated or logged out),
      // or concurrent replay of a rotated token -> revoke ALL active sessions.
      await revokeAllActiveSessions(current.userId, now, "reuse_detected", lock);
      return { status: "reused" };
    }

    const newToken = generateRefreshToken();
    const newTokenHash = hashRefreshToken(newToken);
    const newExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

    await assertLockOwned(lock);

    const claimed = await Session.findOneAndUpdate(
      {
        _id: current._id,
        revokedAt: null,
        expiresAt: { $gt: now },
      },
      {
        $set: {
          revokedAt: now,
          revocationReason: "rotated",
          replacedByHash: newTokenHash,
        },
      },
      { returnDocument: "after" }
    ).lean();

    if (!claimed) {
      return { status: "invalid" };
    }

    let childSession;
    try {
      await assertLockOwned(lock);

      childSession = await Session.create({
        userId: current.userId,
        tokenHash: newTokenHash,
        familyId: current.familyId,
        expiresAt: newExpiresAt,
        revokedAt: null,
        revocationReason: null,
        replacedByHash: null,
        createdAt: now,
        updatedAt: now,
      });
    } catch (error) {
      // If we lost lock ownership, do NOT mutate parent or child sessions
      if (error && error.code === "SESSION_LOCK_LOST") {
        throw error;
      }

      // Guarded recovery for ambiguous insert failures where MongoDB may have
      // committed the child before an acknowledgement/network error surfaced.
      try {
        await assertLockOwned(lock);

        const existingChild = await Session.findOne({
          tokenHash: newTokenHash,
        }).lean();

        if (!existingChild) {
          // Case A: Lookup succeeded and confirmed no child exists
          await restoreParentIfUnchanged(
            current.userId,
            current._id,
            newTokenHash,
            current.familyId,
            now,
            lock
          );
        } else if (
          String(existingChild.userId) === String(current.userId) &&
          existingChild.tokenHash === newTokenHash &&
          existingChild.familyId === current.familyId &&
          new Date(existingChild.expiresAt).getTime() ===
            newExpiresAt.getTime() &&
          existingChild.revokedAt === null &&
          existingChild.revocationReason === null &&
          existingChild.replacedByHash === null &&
          new Date(existingChild.expiresAt).getTime() > now.getTime()
        ) {
          // Case B: Ambiguous insert actually committed this exact active child
          const outcome = await compensateRotationUnderLock({
            userId: current.userId,
            parentSessionId: current._id,
            childSessionId: existingChild._id,
            childTokenHash: newTokenHash,
            expectedFamilyId: current.familyId,
            expectedChildExpiresAt: newExpiresAt,
            now,
            lock,
          });
          if (!outcome.rolledBack) {
            console.error(
              `[Auth] Ambiguous rotation compensation refused (reason: ${outcome.reason}).`
            );
          }
        } else {
          // Case D: Child exists but does not match the expected active state
          console.error(
            "[Auth] Ambiguous rotation compensation refused (reason: child_state_mismatch)."
          );
        }
      } catch (recoveryError) {
        // Case C: Lookup or lock check failed -> fail closed, log safe metadata only
        console.error(
          "[Auth] Ambiguous rotation recovery failed closed:",
          recoveryError && recoveryError.code
            ? recoveryError.code
            : recoveryError && recoveryError.name
        );
      }

      throw error;
    }

    try {
      await enforceActiveSessionLimit(current.userId, now, lock);
    } catch (error) {
      // Never perform stale compensation if lock ownership has been lost
      if (error && error.code === "SESSION_LOCK_LOST") {
        throw error;
      }

      try {
        const outcome = await compensateRotationUnderLock({
          userId: current.userId,
          parentSessionId: current._id,
          childSessionId: childSession._id,
          childTokenHash: newTokenHash,
          expectedFamilyId: current.familyId,
          expectedChildExpiresAt: newExpiresAt,
          now,
          lock,
        });
        if (!outcome.rolledBack) {
          console.error(
            `[Auth] Rotation admission compensation was not applied (reason: ${outcome.reason}).`
          );
        }
      } catch (compensationError) {
        console.error(
          "[Auth] Rotation admission compensation failed:",
          compensationError && compensationError.code
            ? compensationError.code
            : compensationError && compensationError.name
        );
      }

      throw error;
    }

    return {
      status: "rotated",
      userId: current.userId,
      tokenVersion: user.tokenVersion ?? 0,
      parentSessionId: current._id,
      sessionId: childSession._id,
      token: newToken,
      tokenHash: newTokenHash,
      expiresAt: newExpiresAt,
      familyId: current.familyId,
    };
  });
}

async function revokeSessionByToken(rawToken, explicitNow) {
  if (!isValidRefreshTokenFormat(rawToken)) {
    return { revoked: false };
  }

  const checkNow = explicitNow || new Date();
  const tokenHash = hashRefreshToken(rawToken);
  const initial = await Session.findOne({ tokenHash })
    .select("_id userId familyId expiresAt")
    .lean();

  if (!initial) {
    return { revoked: false };
  }

  if (new Date(initial.expiresAt).getTime() <= checkNow.getTime()) {
    await Session.deleteOne({
      _id: initial._id,
      expiresAt: { $lte: checkNow },
    });
    return { revoked: false };
  }

  return withUserSessionLock(initial.userId, async (lock) => {
    const now = explicitNow || new Date();

    await assertLockOwned(lock);

    const session = await Session.findById(initial._id)
      .select("_id userId familyId expiresAt")
      .lean();

    if (!session) {
      return { revoked: false };
    }

    if (new Date(session.expiresAt).getTime() <= now.getTime()) {
      await assertLockOwned(lock);
      await Session.deleteOne({
        _id: session._id,
        expiresAt: { $lte: now },
      });
      return { revoked: false };
    }

    await revokeFamilySessions(
      session.userId,
      session.familyId,
      now,
      "logout",
      lock
    );

    return { revoked: true };
  });
}

module.exports = {
  LOCK_LEASE_TTL_MS,
  LOCK_RENEW_INTERVAL_MS,
  LOCK_ACQUIRE_TIMEOUT_MS,
  acquireUserSessionLock,
  renewUserSessionLock,
  releaseUserSessionLock,
  isLockStillOwned,
  assertLockOwned,
  withUserSessionLock,
  enforceActiveSessionLimit,
  revokeAllActiveSessions,
  revokeFamilySessions,
  rollbackRotation,
  createSession,
  rotateSession,
  revokeSessionByToken,
};
