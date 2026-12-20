const express = require("express");
const { authenticate } = require("../middleware/authMiddleware");
const {
  createMealPlan,
  listMealPlans,
  getMealPlanById,
  updateMealPlan,
  deleteMealPlan,
  addMeal,
  updateMeal,
  deleteMeal,
  getShoppingList,
} = require("../controllers/mealPlanController");

const router = express.Router();

// Every meal-plan endpoint requires authentication and scopes queries to req.user.id
router.use(authenticate);

router.post("/", createMealPlan);
router.get("/", listMealPlans);
router.get("/:id/shopping-list", getShoppingList);
router.post("/:id/meals", addMeal);
router.patch("/:id/meals/:mealId", updateMeal);
router.delete("/:id/meals/:mealId", deleteMeal);
router.get("/:id", getMealPlanById);
router.patch("/:id", updateMealPlan);
router.delete("/:id", deleteMealPlan);

module.exports = router;
