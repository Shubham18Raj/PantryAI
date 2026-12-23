const { z } = require("zod");
const { AI_LIMITS, AI_CONTEXT_LIMITS } = require("../config/aiConfig");

const DEFAULT_CONTEXT_OPTIONS = Object.freeze({
  useKitchenContext: true,
  includePantry: true,
  includePreferences: true,
  includeRecipes: true,
  includeMealPlan: true,
  expiringSoonDays: AI_CONTEXT_LIMITS.DEFAULT_EXPIRING_SOON_DAYS,
});

const historyMessageSchema = z.strictObject({
  role: z.enum(["user", "assistant"], {
    error: 'History message role must be "user" or "assistant".',
  }),
  content: z
    .string({ error: "History message content must be a string." })
    .trim()
    .min(1, "History message content cannot be empty.")
    .max(
      AI_LIMITS.MAX_HISTORY_MESSAGE_LENGTH,
      `History message content cannot exceed ${AI_LIMITS.MAX_HISTORY_MESSAGE_LENGTH} characters.`
    ),
});

const aiContextOptionsSchema = z
  .strictObject({
    useKitchenContext: z
      .boolean({ error: "useKitchenContext must be a boolean." })
      .default(true),
    includePantry: z
      .boolean({ error: "includePantry must be a boolean." })
      .default(true),
    includePreferences: z
      .boolean({ error: "includePreferences must be a boolean." })
      .default(true),
    includeRecipes: z
      .boolean({ error: "includeRecipes must be a boolean." })
      .default(true),
    includeMealPlan: z
      .boolean({ error: "includeMealPlan must be a boolean." })
      .default(true),
    expiringSoonDays: z
      .number({ error: "expiringSoonDays must be an integer between 1 and 30." })
      .int("expiringSoonDays must be an integer between 1 and 30.")
      .min(1, "expiringSoonDays must be an integer between 1 and 30.")
      .max(30, "expiringSoonDays must be an integer between 1 and 30.")
      .default(AI_CONTEXT_LIMITS.DEFAULT_EXPIRING_SOON_DAYS),
  })
  .default({ ...DEFAULT_CONTEXT_OPTIONS });

const aiChatBodySchema = z.strictObject({
  message: z
    .string({ error: "Message is required." })
    .trim()
    .min(1, "Message cannot be empty.")
    .max(
      AI_LIMITS.MAX_MESSAGE_LENGTH,
      `Message cannot exceed ${AI_LIMITS.MAX_MESSAGE_LENGTH} characters.`
    ),
  conversationHistory: z
    .array(historyMessageSchema, {
      error: "conversationHistory must be an array of messages.",
    })
    .max(
      AI_LIMITS.MAX_HISTORY_MESSAGES,
      `conversationHistory cannot contain more than ${AI_LIMITS.MAX_HISTORY_MESSAGES} messages.`
    )
    .refine((entries) => {
      const totalChars = entries.reduce(
        (sum, entry) => sum + entry.content.length,
        0
      );
      return totalChars <= AI_LIMITS.MAX_HISTORY_TOTAL_CHARS;
    }, `conversationHistory cannot exceed ${AI_LIMITS.MAX_HISTORY_TOTAL_CHARS} total characters.`)
    .optional()
    .default([]),
  context: aiContextOptionsSchema,
});

module.exports = {
  DEFAULT_CONTEXT_OPTIONS,
  aiContextOptionsSchema,
  aiChatBodySchema,
};
