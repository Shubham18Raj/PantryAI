import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  AlertTriangle,
  Loader2,
  Moon,
  Plus,
  Save,
  ShieldAlert,
  Sun,
  User,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { updateMe } from '../api/authApi'
import { useAuth } from '../context/useAuth'
import { useTheme } from '../context/useTheme'
import { recipeKeys } from '../hooks/useRecipes'
import { Button } from '../components/ui/Button'
import { getPantryErrorMessage } from '../components/pantry/pantryConstants'

const DIET_OPTIONS = [
  { value: 'vegetarian', label: 'Vegetarian' },
  { value: 'vegan', label: 'Vegan' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'non-vegetarian', label: 'Non-Vegetarian' },
  { value: 'gluten-free', label: 'Gluten-Free' },
  { value: 'dairy-free', label: 'Dairy-Free' },
  { value: 'nut-free', label: 'Nut-Free' },
]

function TagListEditor({
  id,
  label,
  helperText,
  placeholder,
  values,
  maxItems,
  tone = 'neutral',
  onChange,
}) {
  const [draft, setDraft] = useState('')

  const handleAdd = () => {
    const normalized = draft.trim().toLowerCase()
    if (!normalized) return
    if (normalized.length > 50) {
      toast.error('Each entry cannot exceed 50 characters.')
      return
    }
    if (values.includes(normalized)) {
      setDraft('')
      return
    }
    if (values.length >= maxItems) {
      toast.error(`Maximum ${maxItems} entries allowed.`)
      return
    }
    onChange([...values, normalized])
    setDraft('')
  }

  const handleRemove = (target) => {
    onChange(values.filter((item) => item !== target))
  }

  const chipStyle =
    tone === 'allergy'
      ? 'bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)] border border-[var(--accent-terracotta)]/20'
      : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
          {tone === 'allergy' ? (
            <AlertTriangle className="w-4 h-4 text-[var(--accent-terracotta)]" aria-hidden="true" />
          ) : null}
          {label}
        </label>
        <span className="text-xs text-[var(--text-muted)]">
          {values.length}/{maxItems}
        </span>
      </div>
      {helperText ? (
        <p className="text-xs text-[var(--text-secondary)]">{helperText}</p>
      ) : null}

      <div className="flex gap-2">
        <input
          id={id}
          type="text"
          value={draft}
          maxLength={50}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              handleAdd()
            }
          }}
          placeholder={placeholder}
          className="flex-1 h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--brand-primary)]"
        />
        <Button variant="secondary" size="md" onClick={handleAdd}>
          <Plus className="w-4 h-4" aria-hidden="true" />
          Add
        </Button>
      </div>

      {values.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {values.map((tag) => (
            <span
              key={tag}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold capitalize ${chipStyle}`}
            >
              {tag}
              <button
                type="button"
                onClick={() => handleRemove(tag)}
                aria-label={`Remove ${tag}`}
                className="hover:opacity-70 cursor-pointer"
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      ) : (
        <p className="text-xs text-[var(--text-muted)] italic">None added yet.</p>
      )}
    </div>
  )
}

export function SettingsPage() {
  const queryClient = useQueryClient()
  const { user, setUser } = useAuth()
  const { theme, setTheme } = useTheme()

  const prefs = user?.preferences || {}

  const [name, setName] = useState(user?.name || '')
  const [diet, setDiet] = useState(Array.isArray(prefs.diet) ? prefs.diet : [])
  const [cuisines, setCuisines] = useState(
    Array.isArray(prefs.cuisines) ? prefs.cuisines : [],
  )
  const [allergies, setAllergies] = useState(
    Array.isArray(prefs.allergies) ? prefs.allergies : [],
  )
  const [excludedIngredients, setExcludedIngredients] = useState(
    Array.isArray(prefs.excludedIngredients) ? prefs.excludedIngredients : [],
  )

  const [isSavingProfile, setIsSavingProfile] = useState(false)
  const [isSavingPrefs, setIsSavingPrefs] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [prefsError, setPrefsError] = useState('')

  const toggleDiet = (value) => {
    setDiet((prev) =>
      prev.includes(value)
        ? prev.filter((item) => item !== value)
        : [...prev, value],
    )
  }

  const handleSaveProfile = async (event) => {
    event.preventDefault()
    setProfileError('')
    const trimmedName = name.trim()
    if (!trimmedName) {
      setProfileError('Name cannot be empty.')
      return
    }
    if (trimmedName.length > 100) {
      setProfileError('Name cannot exceed 100 characters.')
      return
    }

    setIsSavingProfile(true)
    try {
      const payload = await updateMe({ name: trimmedName })
      if (payload?.data?.user) {
        setUser(payload.data.user)
        setName(payload.data.user.name)
      }
      toast.success('Profile updated successfully')
    } catch (error) {
      setProfileError(getPantryErrorMessage(error, 'Could not update profile.'))
    } finally {
      setIsSavingProfile(false)
    }
  }

  const handleSavePreferences = async (event) => {
    event.preventDefault()
    setPrefsError('')
    setIsSavingPrefs(true)
    try {
      const payload = await updateMe({
        preferences: {
          diet,
          cuisines,
          allergies,
          excludedIngredients,
        },
      })
      if (payload?.data?.user) {
        setUser(payload.data.user)
      }
      await queryClient.invalidateQueries({
        queryKey: recipeKeys.recommendations(),
      })
      toast.success('Dietary & safety preferences saved')
    } catch (error) {
      setPrefsError(
        getPantryErrorMessage(error, 'Could not save preferences.'),
      )
    } finally {
      setIsSavingPrefs(false)
    }
  }

  const memberSince = user?.createdAt
    ? new Intl.DateTimeFormat('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      }).format(new Date(user.createdAt))
    : null

  return (
    <div className="space-y-7 max-w-4xl animate-fade-in-up">
      {/* Header */}
      <section>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)]">
          Profile &amp; Settings
        </h1>
        <p className="text-sm text-[var(--text-secondary)] mt-1.5">
          Manage your account details, dietary &amp; allergy safety preferences, and workspace appearance.
        </p>
      </section>

      {/* Profile Card */}
      <section className="surface-card rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex items-center gap-3 pb-4 border-b border-[var(--border-subtle)]">
          <span className="w-10 h-10 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
            <User className="w-5 h-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              Account Profile
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {memberSince ? `Member since ${memberSince}` : 'Your PantryAI account details'}
            </p>
          </div>
        </div>

        {profileError ? (
          <div
            role="alert"
            className="flex items-start gap-2 p-3 rounded-xl bg-[var(--status-danger-soft)] text-xs font-medium text-[var(--status-danger)]"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{profileError}</span>
          </div>
        ) : null}

        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="profile-name" className="block text-sm font-medium text-[var(--text-primary)]">
                Display name
              </label>
              <input
                id="profile-name"
                type="text"
                maxLength={100}
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={isSavingProfile}
                className="w-full h-10 px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="profile-email" className="block text-sm font-medium text-[var(--text-primary)]">
                Email address
              </label>
              <input
                id="profile-email"
                type="email"
                value={user?.email || ''}
                readOnly
                disabled
                className="w-full h-10 px-3 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-sm text-[var(--text-muted)] cursor-not-allowed"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-2">
            <span className="text-xs text-[var(--text-muted)] capitalize">
              Role: <strong className="text-[var(--text-secondary)]">{user?.role || 'user'}</strong>
            </span>
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={isSavingProfile}
            >
              {isSavingProfile ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Saving…</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" aria-hidden="true" />
                  <span>Save profile</span>
                </>
              )}
            </Button>
          </div>
        </form>
      </section>

      {/* Dietary & Safety Preferences */}
      <section className="surface-card rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex items-center gap-3 pb-4 border-b border-[var(--border-subtle)]">
          <span className="w-10 h-10 rounded-xl bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)] flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              Dietary &amp; Safety Preferences
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Used automatically by PantryAI&rsquo;s recipe recommendation engine.
            </p>
          </div>
        </div>

        {prefsError ? (
          <div
            role="alert"
            className="flex items-start gap-2 p-3 rounded-xl bg-[var(--status-danger-soft)] text-xs font-medium text-[var(--status-danger)]"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{prefsError}</span>
          </div>
        ) : null}

        <form onSubmit={handleSavePreferences} className="space-y-6">
          {/* Diet Multi-Select */}
          <div className="space-y-2">
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              Dietary patterns
            </p>
            <div className="flex flex-wrap gap-2">
              {DIET_OPTIONS.map((option) => {
                const active = diet.includes(option.value)
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleDiet(option.value)}
                    className={`h-9 px-3.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--brand-primary)] text-[var(--brand-primary-fg)] border-[var(--brand-primary)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>
          </div>

          <TagListEditor
            id="pref-cuisines"
            label="Preferred cuisines"
            helperText="Boosts matching cuisines in your recipe recommendations."
            placeholder="e.g., indian, italian, mexican"
            values={cuisines}
            maxItems={30}
            onChange={setCuisines}
          />

          <TagListEditor
            id="pref-allergies"
            label="Allergies (Hard Safety Exclusions)"
            helperText="Strictly excluded from recipe recommendations using declared recipe allergens."
            placeholder="e.g., peanuts, dairy, gluten"
            values={allergies}
            maxItems={50}
            tone="allergy"
            onChange={setAllergies}
          />

          <TagListEditor
            id="pref-excluded"
            label="Excluded ingredients (Personal Avoidances)"
            helperText="Separate from food allergies — ingredients you prefer not to cook with."
            placeholder="e.g., cilantro, mushrooms"
            values={excludedIngredients}
            maxItems={50}
            onChange={setExcludedIngredients}
          />

          <div className="flex justify-end pt-2 border-t border-[var(--border-subtle)]">
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={isSavingPrefs}
            >
              {isSavingPrefs ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Saving…</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" aria-hidden="true" />
                  <span>Save preferences</span>
                </>
              )}
            </Button>
          </div>
        </form>
      </section>

      {/* Appearance */}
      <section className="surface-card rounded-2xl p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="text-base font-bold text-[var(--text-primary)]">
            Appearance
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Choose your preferred workspace theme. Stored locally on this device (no auth data).
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setTheme('light')}
            aria-pressed={theme === 'light'}
            className={`p-4 rounded-xl border flex items-center gap-3 text-left transition-all cursor-pointer ${
              theme === 'light'
                ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 hover:border-[var(--border-strong)]'
            }`}
          >
            <Sun className="w-5 h-5 text-[var(--brand-primary)] shrink-0" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                Light mode
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                Warm ivory &amp; forest green
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setTheme('dark')}
            aria-pressed={theme === 'dark'}
            className={`p-4 rounded-xl border flex items-center gap-3 text-left transition-all cursor-pointer ${
              theme === 'dark'
                ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 hover:border-[var(--border-strong)]'
            }`}
          >
            <Moon className="w-5 h-5 text-[var(--brand-primary)] shrink-0" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                Dark mode
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                Deep forest charcoal
              </p>
            </div>
          </button>
        </div>
      </section>
    </div>
  )
}
