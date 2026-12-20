import mediterraneanBowlImg from '../assets/recipes/mediterranean-bowl.jpg'
import tuscanPastaImg from '../assets/recipes/tuscan-pasta.jpg'
import herbSalmonImg from '../assets/recipes/herb-salmon.jpg'
import lentilDalImg from '../assets/recipes/lentil-dal.jpg'

/**
 * Clearly marked frontend demo data for the Dashboard preview.
 * None of these values come from the backend API.
 */
export const DEMO_STATS = [
  {
    id: 'pantry-total',
    label: 'Total Pantry Ingredients',
    value: 34,
    hint: '4 categories stocked',
    tone: 'forest',
    badge: 'Demo',
    target: 'pantry',
  },
  {
    id: 'expiring-soon',
    label: 'Expiring Soon',
    value: 3,
    hint: 'Within next 4 days',
    tone: 'terracotta',
    badge: 'Use first',
    target: 'pantry',
  },
  {
    id: 'saved-recipes',
    label: 'Saved Recipes',
    value: 18,
    hint: '6 ready to cook now',
    tone: 'sage',
    badge: 'Favorites',
    target: 'favorites',
  },
  {
    id: 'planned-meals',
    label: 'Planned Meals',
    value: 12,
    hint: 'This week (Mon – Sun)',
    tone: 'warning',
    badge: 'On track',
    target: 'planner',
  },
]

export const DEMO_EXPIRING_INGREDIENTS = [
  {
    id: 'ing-spinach',
    name: 'Baby Spinach',
    quantity: '250 g',
    category: 'Leafy Greens',
    expiryLabel: 'Expires today',
    status: 'expired',
    emoji: '🥬',
  },
  {
    id: 'ing-avocado',
    name: 'Ripe Avocados',
    quantity: '2 pcs',
    category: 'Produce',
    expiryLabel: 'In 2 days',
    status: 'expiring_soon',
    emoji: '🥑',
  },
  {
    id: 'ing-salmon',
    name: 'Atlantic Salmon Fillet',
    quantity: '400 g',
    category: 'Protein',
    expiryLabel: 'In 2 days',
    status: 'expiring_soon',
    emoji: '🐟',
  },
  {
    id: 'ing-tomatoes',
    name: 'Cherry Tomatoes',
    quantity: '300 g',
    category: 'Produce',
    expiryLabel: 'In 4 days',
    status: 'expiring_soon',
    emoji: '🍅',
  },
]

export const DEMO_RECOMMENDED_RECIPES = [
  {
    id: 'rec-mediterranean-bowl',
    title: 'Roasted Chickpea & Avocado Bowl',
    description:
      'Charred zucchini, roasted chickpeas, juicy cherry tomatoes, and herbed tahini drizzle.',
    cuisine: 'Mediterranean',
    difficulty: 'Easy',
    cookTime: '25 min',
    matchPercent: 95,
    missingCount: 0,
    image: mediterraneanBowlImg,
  },
  {
    id: 'rec-tuscan-pasta',
    title: 'Creamy Tuscan Spinach Pasta',
    description:
      'Silky garlic fettuccine tossed with golden mushrooms, fresh baby spinach, and shaved parmesan.',
    cuisine: 'Italian',
    difficulty: 'Easy',
    cookTime: '20 min',
    matchPercent: 90,
    missingCount: 1,
    image: tuscanPastaImg,
  },
  {
    id: 'rec-herb-salmon',
    title: 'Herb-Crusted Salmon & Baby Potatoes',
    description:
      'Crisp dill-crusted salmon roasted alongside tender baby potatoes and charred asparagus.',
    cuisine: 'Nordic',
    difficulty: 'Medium',
    cookTime: '30 min',
    matchPercent: 86,
    missingCount: 1,
    image: herbSalmonImg,
  },
  {
    id: 'rec-lentil-dal',
    title: 'Spiced Red Lentil Dal Tadka',
    description:
      'Warming red lentils finished with sizzling garlic-cumin tadka, cilantro, and toasted flatbread.',
    cuisine: 'Indian',
    difficulty: 'Easy',
    cookTime: '35 min',
    matchPercent: 88,
    missingCount: 2,
    image: lentilDalImg,
  },
]

export const DEMO_WEEKLY_MEALS = [
  {
    day: 'Mon',
    date: 'Dec 21',
    isToday: true,
    breakfast: 'Oatmeal & Berries',
    lunch: 'Chickpea Avocado Bowl',
    dinner: 'Tuscan Spinach Pasta',
  },
  {
    day: 'Tue',
    date: 'Dec 22',
    isToday: false,
    breakfast: 'Greek Yogurt Parfait',
    lunch: 'Red Lentil Dal Bowl',
    dinner: 'Herb-Crusted Salmon',
  },
  {
    day: 'Wed',
    date: 'Dec 23',
    isToday: false,
    breakfast: 'Avocado Sourdough Toast',
    lunch: 'Roasted Veg Wrap',
    dinner: 'Tomato Basil Soup',
  },
  {
    day: 'Thu',
    date: 'Dec 24',
    isToday: false,
    breakfast: 'Masala Omelette',
    lunch: 'Quinoa Harvest Salad',
    dinner: 'Garlic Butter Paneer',
  },
  {
    day: 'Fri',
    date: 'Dec 25',
    isToday: false,
    breakfast: 'Cinnamon Pancakes',
    lunch: 'Herbed Flatbread Melt',
    dinner: 'Lemon Herb Roast',
  },
]
