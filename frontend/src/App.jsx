import { Suspense, lazy, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import toast from 'react-hot-toast'
import {
  BookOpen,
  CalendarDays,
  Heart,
  Package,
  Settings,
  ShoppingBag,
} from 'lucide-react'
import { ThemeProvider } from './context/ThemeContext'
import { Sidebar } from './components/layout/Sidebar'
import { Navbar } from './components/layout/Navbar'
import { ProtectedRoute } from './components/auth/ProtectedRoute'
import { EmptyState } from './components/ui/EmptyState'
import { Button } from './components/ui/Button'
import { PageLoader } from './components/ui/PageLoader'

function lazyNamed(loader, exportName) {
  return lazy(() =>
    loader().then((module) => ({ default: module[exportName] })),
  )
}

const Dashboard = lazyNamed(() => import('./pages/Dashboard'), 'Dashboard')
const IngredientsPage = lazyNamed(
  () => import('./pages/IngredientsPage'),
  'IngredientsPage',
)
const PantryPage = lazyNamed(() => import('./pages/PantryPage'), 'PantryPage')
const RecipesPage = lazyNamed(() => import('./pages/RecipesPage'), 'RecipesPage')
const RecipeDetailPage = lazyNamed(
  () => import('./pages/RecipeDetailPage'),
  'RecipeDetailPage',
)
const MealPlannerPage = lazyNamed(
  () => import('./pages/MealPlannerPage'),
  'MealPlannerPage',
)
const ShoppingListPage = lazyNamed(
  () => import('./pages/ShoppingListPage'),
  'ShoppingListPage',
)
const FavoritesPage = lazyNamed(
  () => import('./pages/FavoritesPage'),
  'FavoritesPage',
)
const SettingsPage = lazyNamed(
  () => import('./pages/SettingsPage'),
  'SettingsPage',
)
const AssistantPage = lazyNamed(
  () => import('./pages/AssistantPage'),
  'AssistantPage',
)
const LoginPage = lazyNamed(() => import('./pages/LoginPage'), 'LoginPage')
const RegisterPage = lazyNamed(
  () => import('./pages/RegisterPage'),
  'RegisterPage',
)

const SECTION_META = {
  recipes: {
    icon: BookOpen,
    title: 'Explore Recipes',
    description:
      'Full searchable recipe catalog with dietary filters and pantry-availability matching will be built in the next milestone.',
  },
  pantry: {
    icon: Package,
    title: 'My Pantry',
    description:
      'Manage your stocked ingredients, quantities, low-stock thresholds, and expiry dates with live backend integration soon.',
  },
  planner: {
    icon: CalendarDays,
    title: 'Meal Planner',
    description:
      'Interactive weekly meal scheduling connected to your PantryAI meal plans API is coming in the next milestone.',
  },
  shopping: {
    icon: ShoppingBag,
    title: 'Shopping List',
    description:
      'Automatically aggregated shopping lists computed from your planned meals and current pantry stock will appear here.',
  },
  favorites: {
    icon: Heart,
    title: 'Favorites',
    description:
      'Your saved recipes and personal collections will be synced here once connected to the Favorites API.',
  },
  settings: {
    icon: Settings,
    title: 'Settings & Profile',
    description:
      'Manage your PantryAI account profile, dietary preferences, allergies, and security settings here.',
  },
}

function AppLayout() {
  const [activePage, setActivePage] = useState('dashboard')
  const [selectedRecipeId, setSelectedRecipeId] = useState(null)
  const [selectedPlanId, setSelectedPlanId] = useState('')
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')

  const handleNavigate = (page) => {
    setSelectedRecipeId(null)
    setActivePage(page)
  }

  const handleOpenShoppingList = (planId) => {
    setSelectedPlanId(planId || '')
    setSelectedRecipeId(null)
    setActivePage('shopping')
  }

  const handleSelectRecipe = (recipeId) => {
    setSelectedRecipeId(recipeId)
    setActivePage('recipes')
  }

  const handleNotificationClick = () => {
    toast('3 demo ingredients are expiring within the next 4 days', {
      icon: '⏰',
    })
  }

  const sectionInfo = SECTION_META[activePage]

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] transition-colors duration-200">
      <Sidebar
        activePage={activePage}
        onNavigate={handleNavigate}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="lg:pl-[260px] flex flex-col min-h-screen">
        <Navbar
          searchQuery={searchQuery}
          onSearchChange={(event) => setSearchQuery(event.target.value)}
          onClearSearch={() => setSearchQuery('')}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onNotificationClick={handleNotificationClick}
        />

        <main className="flex-1 w-full max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          <Suspense fallback={<PageLoader label="Loading workspace view…" />}>
            {activePage === 'dashboard' ? (
            <Dashboard
              searchQuery={searchQuery}
              onSearchChange={(event) => setSearchQuery(event.target.value)}
              onClearSearch={() => setSearchQuery('')}
              onNavigate={handleNavigate}
              onSelectRecipe={handleSelectRecipe}
            />
          ) : activePage === 'recipes' && selectedRecipeId ? (
            <RecipeDetailPage
              recipeId={selectedRecipeId}
              onBack={() => setSelectedRecipeId(null)}
              onGoToPlanner={() => handleNavigate('planner')}
            />
          ) : activePage === 'recipes' ? (
            <RecipesPage onSelectRecipe={handleSelectRecipe} />
          ) : activePage === 'ingredients' ? (
            <IngredientsPage />
          ) : activePage === 'pantry' ? (
            <PantryPage />
          ) : activePage === 'planner' ? (
            <MealPlannerPage
              onOpenShoppingList={handleOpenShoppingList}
              onSelectRecipe={handleSelectRecipe}
            />
          ) : activePage === 'shopping' ? (
            <ShoppingListPage
              initialPlanId={selectedPlanId}
              onGoToPlanner={() => handleNavigate('planner')}
            />
          ) : activePage === 'favorites' ? (
            <FavoritesPage
              onSelectRecipe={handleSelectRecipe}
              onExploreRecipes={() => handleNavigate('recipes')}
            />
          ) : activePage === 'assistant' ? (
            <AssistantPage onNavigate={handleNavigate} />
          ) : activePage === 'settings' ? (
            <SettingsPage />
          ) : (
            <div className="max-w-2xl mx-auto py-8 animate-fade-in-up">
              <EmptyState
                icon={sectionInfo?.icon}
                title={sectionInfo?.title || 'Coming Soon'}
                description={sectionInfo?.description}
                actionLabel="Back to Dashboard"
                onAction={() => setActivePage('dashboard')}
              />
              <div className="mt-4 flex justify-center">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => toast(`Preview notice for ${sectionInfo?.title}`, { icon: 'ℹ️' })}
                >
                  This module is intentionally out of scope for the Dashboard milestone
                </Button>
              </div>
            </div>
            )}
          </Suspense>
        </main>
      </div>
    </div>
  )
}

function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <Routes>
          <Route
            path="/login"
            element={
              <Suspense fallback={<PageLoader fullScreen label="Loading sign in…" />}>
                <LoginPage />
              </Suspense>
            }
          />
          <Route
            path="/register"
            element={
              <Suspense fallback={<PageLoader fullScreen label="Loading registration…" />}>
                <RegisterPage />
              </Suspense>
            }
          />
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <AppLayout />
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <Toaster
          position="bottom-right"
          toastOptions={{
            duration: 3000,
            style: {
              background: 'var(--bg-elevated)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-subtle)',
              boxShadow: 'var(--shadow-md)',
              borderRadius: '14px',
              fontSize: '13px',
              fontWeight: 500,
            },
            success: {
              iconTheme: {
                primary: 'var(--brand-primary)',
                secondary: '#ffffff',
              },
            },
          }}
        />
      </BrowserRouter>
    </ThemeProvider>
  )
}

export default App
