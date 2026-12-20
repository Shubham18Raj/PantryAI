const mongoose = require("mongoose");

const REVOCATION_REASONS = Object.freeze([
  "rotated",
  "logout",
  "password_changed",
  "reuse_detected",
  "evicted",
  "account_deleted",
]);

const sessionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    // Stores only SHA-256 hex digest of the opaque refresh token
    tokenHash: {
      type: String,
      required: true,
      unique: true,
      match: [/^[a-f0-9]{64}$/, "Token hash must be a SHA-256 hex digest."],
    },
    familyId: {
      type: String,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    revocationReason: {
      type: String,
      enum: {
        values: [...REVOCATION_REASONS, null],
        message: "Invalid revocation reason.",
      },
      default: null,
    },
    replacedByHash: {
      type: String,
      default: null,
    },
  },
  {
    collection: "sessions",
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        delete ret.tokenHash;
        delete ret.replacedByHash;
        delete ret.__v;
        return ret;
      },
    },
  }
);

// Supports active-session counting, deterministic oldest-first eviction, and mass revocation
sessionSchema.index(
  { userId: 1, revokedAt: 1, createdAt: 1, tokenHash: 1 },
  { name: "session_user_active_eviction_idx" }
);

// Supports session-family revocation (e.g., concurrent refresh + logout)
sessionSchema.index(
  { userId: 1, familyId: 1 },
  { name: "session_user_family_idx" }
);

// Automatic MongoDB cleanup of expired session documents
sessionSchema.index(
  { expiresAt: 1 },
  { name: "session_expires_ttl_idx", expireAfterSeconds: 0 }
);

const Session =
  mongoose.models.Session || mongoose.model("Session", sessionSchema);

module.exports = Session;
