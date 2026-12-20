const mongoose = require("mongoose");

const USER_ROLES = Object.freeze(["user", "admin"]);
const ACCOUNT_STATUSES = Object.freeze(["active", "deleting"]);
const DIET_OPTIONS = Object.freeze([
  "vegetarian",
  "vegan",
  "eggetarian",
  "non-vegetarian",
  "gluten-free",
  "dairy-free",
  "nut-free",
]);

// Simple, ReDoS-safe email format check
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const preferencesSchema = new mongoose.Schema(
  {
    diet: {
      type: [
        {
          type: String,
          lowercase: true,
          trim: true,
          enum: {
            values: DIET_OPTIONS,
            message: "Invalid dietary preference value.",
          },
        },
      ],
      default: [],
    },
    cuisines: {
      type: [
        {
          type: String,
          lowercase: true,
          trim: true,
        },
      ],
      default: [],
    },
    // Hard food-safety allergy exclusions (never interchangeable with excludedIngredients)
    allergies: {
      type: [
        {
          type: String,
          lowercase: true,
          trim: true,
        },
      ],
      default: [],
    },
    // Personal taste/dietary ingredient avoidances (separate from safety allergies)
    excludedIngredients: {
      type: [
        {
          type: String,
          lowercase: true,
          trim: true,
        },
      ],
      default: [],
    },
  },
  { _id: false }
);

// Schema definition only (session/rotation logic belongs in the auth service)
const refreshTokenSchema = new mongoose.Schema(
  {
    tokenHash: {
      type: String,
      required: true,
    },
    familyId: {
      type: String,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    createdAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    replacedByHash: {
      type: String,
      default: null,
    },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required."],
      trim: true,
      minlength: [1, "Name cannot be empty."],
      maxlength: [100, "Name cannot exceed 100 characters."],
    },
    email: {
      type: String,
      required: [true, "Email is required."],
      trim: true,
      lowercase: true,
      unique: true,
      maxlength: [254, "Email cannot exceed 254 characters."],
      match: [EMAIL_REGEX, "Please provide a valid email address."],
    },
    // Stores password hashes only (Argon2id hashing/verification lives in auth service)
    passwordHash: {
      type: String,
      required: [true, "Password hash is required."],
      select: false,
      validate: {
        validator: (value) =>
          typeof value === "string" && value.trim().length > 0,
        message: "Password hash cannot be empty.",
      },
    },
    role: {
      type: String,
      enum: {
        values: USER_ROLES,
        message: "Invalid user role.",
      },
      default: "user",
      lowercase: true,
      trim: true,
      required: true,
    },
    accountStatus: {
      type: String,
      enum: {
        values: ACCOUNT_STATUSES,
        message: "Invalid account status.",
      },
      default: "active",
      lowercase: true,
      trim: true,
      required: true,
    },
    deletionStartedAt: {
      type: Date,
      default: null,
    },
    preferences: {
      type: preferencesSchema,
      default: () => ({}),
    },
    refreshTokens: {
      type: [refreshTokenSchema],
      default: [],
      select: false,
    },
  },
  {
    collection: "users",
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        delete ret.passwordHash;
        delete ret.refreshTokens;
        delete ret.__v;
        return ret;
      },
    },
  }
);

// Partial index targeting only deletion-locked accounts so active users stay out of RAM/index
userSchema.index(
  { accountStatus: 1, deletionStartedAt: 1 },
  {
    name: "account_status_deleting_cleanup_idx",
    partialFilterExpression: { accountStatus: "deleting" },
  }
);

const User = mongoose.models.User || mongoose.model("User", userSchema);

module.exports = User;
