const { z } = require("zod");
const { AI_LIMITS } = require("../config/aiConfig");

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
});

module.exports = {
  aiChatBodySchema,
};
