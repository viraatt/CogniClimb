import { useState, useEffect, useRef } from 'react'
import { NavLink } from 'react-router-dom'
import { supabase } from '@/lib/supabaseClient'
import SplashScreen from '@/components/SplashScreen'
import { useSession } from '@/hooks/auth/useSession'
import AuthCard from '@/components/auth/AuthCard'
import Logo from '@/components/Logo'
import Landing from '@/pages/Landing'
import ChatPage from '@/pages/ChatPage'
import DashboardPage from '@/pages/DashboardPage'
import ProfilePage from '@/pages/ProfilePage'
import { Routes, Route, Navigate } from 'react-router-dom'

const NAV_ITEMS = [
  { to: '/', label: 'Home', end: true },
  { to: '/chat', label: 'Chat' },
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/profile', label: 'Profile' },
]

function Shell({ children, session, theme, toggleTheme }) {
  const signedIn = Boolean(session)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef(null)

  useEffect(() => {
    function handleOutside(e) {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false)
      }
    }
    if (menuOpen) document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [menuOpen])

  async function handleLogout() {
    setMenuOpen(false)
    await supabase.auth.signOut()
  }

  return (
    <div className="flex min-h-screen w-full flex-col">
      {/* Top navigation */}
      <header className="sticky top-0 z-10 border-b border-border/80 bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-6 py-3.5">
          <div className="flex items-center gap-6">
            <Logo />
            <nav aria-label="Primary" className="flex items-center gap-1">
              {NAV_ITEMS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      isActive
                        ? 'bg-accent text-accent-foreground'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={toggleTheme}
              type="button"
              className="rounded-md border p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? (
                <svg className="size-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364-6.364l-.707.707M6.343 17.657l-.707.707m0-12.728l.707.707m12.728 12.728l.707.707M12 8a4 4 0 100 8 4 4 0 000-8z" />
                </svg>
              ) : (
                <svg className="size-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
                </svg>
              )}
            </button>
            {signedIn ? (
              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setMenuOpen((o) => !o)}
                  className="flex items-center gap-1.5 rounded-md border border-border/80 bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                  aria-expanded={menuOpen}
                  aria-haspopup="menu"
                >
                  <span className="max-w-36 truncate">{session?.user?.email}</span>
                  <span className="text-[10px] text-muted-foreground">▾</span>
                </button>
                {menuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-1.5 w-48 rounded-md border border-border bg-popover p-1.5 shadow-md z-20"
                  >
                    <p className="truncate px-2 py-1 text-[11px] text-muted-foreground border-b border-border/60 mb-1">
                      {session?.user?.email}
                    </p>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleLogout}
                      className="w-full rounded px-2 py-1.5 text-left text-xs font-medium text-destructive hover:bg-destructive/10 transition-colors"
                    >
                      Log out
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <NavLink
                to="/chat"
                className="rounded-md bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground hover:opacity-90"
              >
                Sign in
              </NavLink>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-6 pt-8">{children}</main>

      <footer className="border-t py-4 text-center text-xs text-muted-foreground">
        CogniClimb
      </footer>
    </div>
  )
}

/** Gate: renders children only when signed in, otherwise the auth card. */
function RequireAuth({ children }) {
  const session = useSession()
  if (session === undefined) {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        Loading…
      </p>
    )
  }
  if (!session) return <AuthCard />
  return children
}

export default function App() {
  // undefined = loading, null = signed out, Session = signed in.
  const session = useSession()

  const [theme, setTheme] = useState(() => {
    try {
      return (
        localStorage.getItem('theme') ||
        (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      )
    } catch {
      return 'light'
    }
  })

  // Splash screen handling – show only on first load
  const [showSplash, setShowSplash] = useState(true)
  useEffect(() => {
    const timer = setTimeout(() => setShowSplash(false), 1100) // match animation length (1100ms)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    try {
      const root = document.documentElement
      if (theme === 'dark') {
        root.classList.add('dark')
      } else {
        root.classList.remove('dark')
      }
      localStorage.setItem('theme', theme)
    } catch {
      /* ignore storage access issues */
    }
  }, [theme])

  function toggleTheme() {
    setTheme((t) => (t === 'light' ? 'dark' : 'light'))
  }

  // Only block the UI while we genuinely don't know yet.
  if (session === undefined) {
    return (
      <main className="mx-auto w-full max-w-2xl p-6">
        <p className="text-sm text-muted-foreground" role="status">
          Loading…
        </p>
      </main>
    )
  }

  return (
    <>
      {showSplash ? (
        <SplashScreen onDone={() => setShowSplash(false)} />
      ) : (
        <Shell session={session} theme={theme} toggleTheme={toggleTheme}>
          <Routes>
            {/* Landing is public — marketing before login. */}
            <Route path="/" element={<Landing />} />
            {/* App routes require an account. */}
            <Route
              path="/chat"
              element={
                <RequireAuth>
                  <ChatPage />
                </RequireAuth>
              }
            />
            <Route
              path="/dashboard"
              element={
                <RequireAuth>
                  <DashboardPage />
                </RequireAuth>
              }
            />
            <Route
              path="/profile"
              element={
                <RequireAuth>
                  <ProfilePage />
                </RequireAuth>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Shell>
      )}
    </>
  )
}
