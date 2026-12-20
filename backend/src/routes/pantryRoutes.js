const express = require("express");
const { authenticate } = require("../middleware/authMiddleware");
const {
  createPantryItem,
  listPantryItems,
  listExpiringItems,
  getPantryItemById,
  updatePantryItem,
  deletePantryItem,
} = require("../controllers/pantryController");

const router = express.Router();

// Every pantry endpoint requires authentication and scopes queries to req.user.id
router.use(authenticate);

// Register literal path before /:id so /expiring is never captured as an ID param
router.get("/expiring", listExpiringItems);
router.post("/", createPantryItem);
router.get("/", listPantryItems);
router.get("/:id", getPantryItemById);
router.patch("/:id", updatePantryItem);
router.delete("/:id", deletePantryItem);

module.exports = router;
