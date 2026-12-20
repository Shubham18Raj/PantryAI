const express = require("express");
const { authenticate } = require("../middleware/authMiddleware");
const {
  listFavorites,
  getFavoriteStatus,
  addFavorite,
  removeFavorite,
} = require("../controllers/favoriteController");

const router = express.Router();

// Every favorite endpoint requires authentication and scopes queries to req.user.id
router.use(authenticate);

router.get("/", listFavorites);
router.get("/:recipeId", getFavoriteStatus);
router.post("/:recipeId", addFavorite);
router.delete("/:recipeId", removeFavorite);

module.exports = router;
