const { z } = require("zod");
const User = require("../models/User");

const DIET_OPTIONS =
  User.schema.path("preferences").schema.path("diet").embeddedSchemaType
    .enumValues;

const nameSchema = z
  .string({ error: "Name is required." })
  .trim()
  .min(1, "Name is required.")
  .max(100, "Name cannot exceed 100 characters.");

const emailSchema = z
  .string({ error: "Email is required." })
  .trim()
  .toLowerCase()
  .min(1, "Email is required.")
  .max(254, "Email cannot exceed 254 characters.")
  .pipe(z.email({ error: "Please provide a valid email address." }));

// Password fields are intentionally never trimmed or lowercased.
const newPasswordSchema = z
  .string({ error: "Password is required." })
  .min(12, "Password must be at least 12 characters long.")
  .max(128, "Password cannot exceed 128 characters.")
  .refine(
    (value) => value.trim().length > 0,
    "Password cannot contain only whitespace."
  );

const currentPasswordSchema = z
  .string({ error: "Password is required." })
  .min(1, "Password is required.")
  .max(128, "Password cannot exceed 128 characters.");

const dedupe = (items) => [...new Set(items)];

const normalizedTagArraySchema = (maxItems, label) =>
  z
    .array(
      z
        .string({ error: `Each ${label} entry must be a string.` })
        .trim()
        .toLowerCase()
        .min(1, `Each ${label} entry must be non-empty.`)
        .max(50, `Each ${label} entry cannot exceed 50 characters.`),
      { error: `${label} must be an array.` }
    )
    .max(maxItems, `${label} cannot contain more than ${maxItems} entries.`)
    .transform(dedupe);

const dietArraySchema = z
  .array(
    z
      .string({ error: "Each dietary preference must be a string." })
      .trim()
      .toLowerCase()
      .pipe(
        z.enum(DIET_OPTIONS, {
          error: "Invalid dietary preference value.",
        })
      ),
    { error: "diet must be an array." }
  )
  .max(DIET_OPTIONS.length, `diet cannot contain more than ${DIET_OPTIONS.length} entries.`)
  .transform(dedupe);

const preferencesUpdateSchema = z.strictObject({
  diet: dietArraySchema.optional(),
  cuisines: normalizedTagArraySchema(30, "cuisines").optional(),
  allergies: normalizedTagArraySchema(50, "allergies").optional(),
  excludedIngredients: normalizedTagArraySchema(
    50,
    "excludedIngredients"
  ).optional(),
});

const registerSchema = z.strictObject({
  name: nameSchema,
  email: emailSchema,
  password: newPasswordSchema,
});

const loginSchema = z.strictObject({
  email: emailSchema,
  password: currentPasswordSchema,
});

const updateProfileSchema = z
  .strictObject({
    name: nameSchema.optional(),
    preferences: preferencesUpdateSchema.optional(),
  })
  .refine((data) => {
    const hasName = data.name !== undefined;
    const hasPreferenceField =
      data.preferences !== undefined &&
      Object.values(data.preferences).some((value) => value !== undefined);
    return hasName || hasPreferenceField;
  }, "Provide at least one profile field to update.");

const changePasswordSchema = z
  .strictObject({
    currentPassword: currentPasswordSchema,
    newPassword: newPasswordSchema,
  })
  .refine(
    (data) => data.newPassword !== data.currentPassword,
    {
      message: "New password must be different from your current password.",
      path: ["newPassword"],
    }
  );

const deleteAccountSchema = z.strictObject({
  password: currentPasswordSchema,
});

module.exports = {
  registerSchema,
  loginSchema,
  updateProfileSchema,
  changePasswordSchema,
  deleteAccountSchema,
};
