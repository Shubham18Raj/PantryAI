const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const { rateLimit } = require("express-rate-limit");
const config = require("./config/env");
const notFound = require("./middleware/notFound");
const errorHandler = require("./middleware/errorHandler");
const authRoutes = require("./routes/authRoutes");
const recipeRoutes = require("./routes/recipeRoutes");
const ingredientRoutes = require("./routes/ingredientRoutes");
const pantryRoutes = require("./routes/pantryRoutes");
const mealPlanRoutes = require("./routes/mealPlanRoutes");
const favoriteRoutes = require("./routes/favoriteRoutes");
const reviewRoutes = require("./routes/reviewRoutes");
const aiRoutes = require("./routes/aiRoutes");

const app = express();

// Explicitly disable Express signature header (defense-in-depth alongside Helmet)
app.disable("x-powered-by");

// Trust an explicit reverse-proxy hop count only (never boolean true, preventing IP spoofing)
app.set("trust proxy", config.trustProxy > 0 ? config.trustProxy : false);

// Set security-related HTTP response headers
app.use(helmet());

// Configure CORS for the React/Vite development frontend with credentials enabled
app.use(
  cors({
    origin: config.frontendUrl,
    credentials: true,
  })
);

// General API rate limiter scoped to /api/v1 (applied before body parsing to shed
// abusive traffic early, and after CORS so browsers can read 429 responses properly)
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 100, // Max 100 requests per IP per window
  standardHeaders: "draft-8", // Send standardized RateLimit headers
  legacyHeaders: false, // Disable legacy X-RateLimit-* headers
  message: {
    success: false,
    message: "Too many requests, please try again later.",
    code: "RATE_LIMIT_EXCEEDED",
  },
});
app.use("/api/v1", apiLimiter);

// Parse JSON request bodies with a 10 KB limit
app.use(express.json({ limit: "10kb" }));

// Parse URL-encoded request bodies with the same 10 KB limit
app.use(express.urlencoded({ extended: false, limit: "10kb" }));

// Root status endpoint (uses the standard PantryAI response envelope)
app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "PantryAI API is running",
    data: {
      service: "PantryAI API",
      status: "ok",
    },
  });
});

// Mount API routes
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/recipes", recipeRoutes);
app.use("/api/v1/ingredients", ingredientRoutes);
app.use("/api/v1/pantry", pantryRoutes);
app.use("/api/v1/meal-plans", mealPlanRoutes);
app.use("/api/v1/favorites", favoriteRoutes);
app.use("/api/v1/reviews", reviewRoutes);
app.use("/api/v1/ai", aiRoutes);

// Handle unknown routes and centralize error responses (must be registered last)
app.use(notFound);
app.use(errorHandler);

module.exports = app;
