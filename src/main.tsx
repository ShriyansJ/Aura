import { lazy, StrictMode, Suspense, Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { boot } from './lib/bridge';
import './styles.css';

// Each window loads only its own surface.
const surface = {
  desktop: lazy(() => import('./surfaces/Desktop')),
  fx: lazy(() => import('./surfaces/Fx')),
  dock: lazy(() => import('./surfaces/Dock')),
  notch: lazy(() => import('./surfaces/Notch')),
  toasts: lazy(() => import('./surfaces/Toasts')),
  meal: lazy(() => import('./surfaces/Meal')),
  companion: lazy(() => import('./surfaces/Companion')),
  app: lazy(() => import('./apps/App')),
  settings: lazy(() => import('./settings/Settings')),
}[boot.surface];

/** A crash in one surface reloads that window only, backing off so it cannot loop. */
class Recover extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  componentDidCatch(e: unknown) {
    console.error(e);
    const n = Number(sessionStorage.getItem('crashes') ?? 0);
    sessionStorage.setItem('crashes', String(n + 1));
    setTimeout(() => location.reload(), Math.min(60_000, 1000 * 4 ** n));
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

if (!import.meta.env.DEV || boot.surface !== 'settings') {
  addEventListener('contextmenu', (e) => {
    if (!(e.target as HTMLElement).closest('input, textarea')) e.preventDefault();
  });
}
// Files dropped on a page must never navigate it.
for (const t of ['dragover', 'drop'] as const) addEventListener(t, (e) => e.preventDefault());

const Surface = surface;
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Recover>
      <Suspense>
        <Surface />
      </Suspense>
    </Recover>
  </StrictMode>,
);
