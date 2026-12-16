import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import Landing from './landing/Landing';
import ErrorBoundary, { CrashScreen } from './components/ErrorBoundary';
import AuthScreen from './auth/AuthScreen';
import { getCurrentUser, logout, type AuthUser } from './auth/api';
import { buildDemoSchool } from './demo/demoSchool';
import { simRef } from './store/simControl';
import { setProjectPersistenceEnabled, useProject } from './store/useProject';

const App = lazy(() => import('./App'));

const isApp = () => location.hash === '#/app';

/** Landing page at the root URL, the simulation at `#/app` (hash routing keeps the static deploy simple). */
export default function Root() {
  const [app, setApp] = useState(isApp);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [sessionState, setSessionState] = useState<'checking' | 'ready' | 'error'>('checking');
  const [guest, setGuest] = useState(false);
  const guestProjectActive = useRef(false);
  useEffect(() => {
    const onHash = () => setApp(isApp());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const checkSession = () => {
    setSessionState('checking');
    getCurrentUser().then((currentUser) => {
      setUser(currentUser);
      setSessionState('ready');
    }).catch(() => setSessionState('error'));
  };

  useEffect(() => {
    let active = true;
    getCurrentUser().then((currentUser) => {
      if (!active) return;
      setUser(currentUser);
      setSessionState('ready');
    }).catch(() => {
      if (active) setSessionState('error');
    });
    return () => { active = false; };
  }, []);

  const signOut = async () => {
    await logout();
    setUser(null);
    location.hash = '';
  };

  const openDemo = () => {
    setProjectPersistenceEnabled(false);
    guestProjectActive.current = true;
    simRef.current = null;
    useProject.getState().loadProject({ ...buildDemoSchool(), backgrounds: [null] });
    useProject.getState().set({ view: '3d', tool: 'select', selectedRoom: null });
    setGuest(true);
    if (!app) location.hash = '#/app';
    window.scrollTo(0, 0);
  };

  const showLogin = () => {
    setGuest(false);
    setSessionState('ready');
  };

  const onAuthenticated = (authenticatedUser: AuthUser) => {
    if (guestProjectActive.current) {
      location.reload();
      return;
    }
    setUser(authenticatedUser);
    setSessionState('ready');
  };

  if (app) {
    if (sessionState === 'checking' && !guest) {
      return <div className="grid min-h-full place-items-center bg-base text-sm font-medium text-ink-dim">Проверяваме сесията…</div>;
    }
    if (sessionState === 'error' && !guest) {
      return (
        <main className="grid min-h-full place-items-center bg-base px-6 text-center">
          <div className="max-w-md rounded-2xl bg-surface p-8 shadow-lg ring-1 ring-black/5">
            <h1 className="font-display text-xl font-bold">Неуспешна връзка с услугата за вход</h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-dim">Проверете дали API и базата данни са достъпни, след което опитайте отново.</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <button type="button" onClick={checkSession} className="rounded-xl bg-accent px-5 py-3 font-semibold text-white transition hover:bg-accent-bright">Опитай отново</button>
              <button type="button" onClick={showLogin} className="rounded-xl border border-line px-5 py-3 font-semibold text-ink transition hover:bg-raised">Към входа</button>
              <button type="button" onClick={openDemo} className="rounded-xl border border-line px-5 py-3 font-semibold text-ink transition hover:bg-raised">Демо без профил</button>
            </div>
          </div>
        </main>
      );
    }
    if (!user && !guest) {
      return <AuthScreen onAuthenticated={onAuthenticated} onDemo={openDemo} />;
    }
    return (
      <ErrorBoundary fallback={(error) => <CrashScreen error={error} />}>
        <Suspense fallback={<div className="grid min-h-full place-items-center bg-base text-sm font-medium text-ink-dim" role="status">Зареждаме симулацията…</div>}>
          <App user={user} guestMode={guest} onLogout={signOut} onLogin={showLogin} />
        </Suspense>
      </ErrorBoundary>
    );
  }
  return (
    <Landing
      onOpen={() => {
        location.hash = '#/app';
        window.scrollTo(0, 0);
      }}
    />
  );
}
