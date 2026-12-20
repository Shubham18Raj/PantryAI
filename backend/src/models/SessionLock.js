const mongoose = require("mongoose");

// Per-user lease document used to serialize session admission, rotation, eviction,
// logout, and rollback across concurrent requests and multiple Node processes on
// standalone MongoDB (no multi-document transactions required).
const sessionLockSchema = new mongoose.Schema(
  {
    _id: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    ownerId: {
      type: String,
      default: null,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    collection: "sessionlocks",
    versionKey: false,
  }
);

// Automatically reaps idle/released lock documents (active leases have future expiresAt)
sessionLockSchema.index(
  { expiresAt: 1 },
  { name: "sessionlock_expires_ttl_idx", expireAfterSeconds: 0 }
);

const SessionLock =
  mongoose.models.SessionLock ||
  mongoose.model("SessionLock", sessionLockSchema);

module.exports = SessionLock;
