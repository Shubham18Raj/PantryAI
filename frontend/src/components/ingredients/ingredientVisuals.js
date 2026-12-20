import {
  Apple,
  Bean,
  Carrot,
  Droplets,
  Flame,
  FlaskConical,
  Leaf,
  Milk,
  Package,
  UtensilsCrossed,
  Wheat,
} from 'lucide-react'

export const CATEGORY_VISUALS = {
  vegetable: {
    Icon: Carrot,
    bg: 'bg-[#e8f2ec] dark:bg-[#1a2e23]',
    text: 'text-[#1e4d3b] dark:text-[#68b693]',
    border: 'border-[#cfe2d6] dark:border-[#2a4536]',
  },
  fruit: {
    Icon: Apple,
    bg: 'bg-[#faeee9] dark:bg-[#31211c]',
    text: 'text-[#c86d51] dark:text-[#e39378]',
    border: 'border-[#f0d5ca] dark:border-[#493028]',
  },
  grain: {
    Icon: Wheat,
    bg: 'bg-[#f8f1df] dark:bg-[#2d2515]',
    text: 'text-[#9e6f18] dark:text-[#dfb15b]',
    border: 'border-[#ebdcb9] dark:border-[#45381f]',
  },
  legume: {
    Icon: Bean,
    bg: 'bg-[#f2ece2] dark:bg-[#2a241d]',
    text: 'text-[#6e5236] dark:text-[#c7a683]',
    border: 'border-[#e2d7c6] dark:border-[#40362b]',
  },
  dairy: {
    Icon: Milk,
    bg: 'bg-[#eef3f7] dark:bg-[#1b2730]',
    text: 'text-[#426a86] dark:text-[#8eb7d4]',
    border: 'border-[#d6e2eb] dark:border-[#2a3b47]',
  },
  protein: {
    Icon: UtensilsCrossed,
    bg: 'bg-[#f8eae6] dark:bg-[#32201d]',
    text: 'text-[#a34c3a] dark:text-[#e08976]',
    border: 'border-[#edd0c8] dark:border-[#4a2f2a]',
  },
  spice: {
    Icon: Flame,
    bg: 'bg-[#faefe3] dark:bg-[#312316]',
    text: 'text-[#b55b27] dark:text-[#e59a69]',
    border: 'border-[#f0d7bd] dark:border-[#4a3521]',
  },
  oil: {
    Icon: Droplets,
    bg: 'bg-[#f5f2e1] dark:bg-[#2b2816]',
    text: 'text-[#84781f] dark:text-[#cfc268]',
    border: 'border-[#e6e0be] dark:border-[#413c21]',
  },
  condiment: {
    Icon: FlaskConical,
    bg: 'bg-[#f0eceb] dark:bg-[#282221]',
    text: 'text-[#735552] dark:text-[#c4a19d]',
    border: 'border-[#dfd6d4] dark:border-[#3c3331]',
  },
  herb: {
    Icon: Leaf,
    bg: 'bg-[#e7f2ea] dark:bg-[#192d22]',
    text: 'text-[#2a6f4e] dark:text-[#6bc498]',
    border: 'border-[#cce2d3] dark:border-[#274434]',
  },
  other: {
    Icon: Package,
    bg: 'bg-[var(--bg-subtle)]',
    text: 'text-[var(--text-secondary)]',
    border: 'border-[var(--border-subtle)]',
  },
}

export function getCategoryVisual(category) {
  return CATEGORY_VISUALS[category] || CATEGORY_VISUALS.other
}
