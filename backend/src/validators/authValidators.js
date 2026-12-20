const { z } = require("zod");

const emailSchema = z
  .string({ error: "Email is required." })
  .trim()
  .toLowerCase()
  .min(1, "Email is required.")
  .max(254, "Email cannot exceed 254 characters.")
  .pipe(z.email({ error: "Please provide a valid email address." }));

const registerSchema = z.strictObject({
  name: z
    .string({ error: "Name is required." })
    .trim()
    .min(1, "Name is required.")
    .max(100, "Name cannot exceed 100 characters."),
  email: emailSchema,
  password: z
    .string({ error: "Password is required." })
    .min(12, "Password must be at least 12 characters long.")
    .max(128, "Password cannot exceed 128 characters.")
    .refine(
      (value) => value.trim().length > 0,
      "Password cannot contain only whitespace."
    ),
});

const loginSchema = z.strictObject({
  email: emailSchema,
  password: z
    .string({ error: "Password is required." })
    .min(1, "Password is required.")
    .max(128, "Password cannot exceed 128 characters."),
});

module.exports = {
  registerSchema,
  loginSchema,
};
