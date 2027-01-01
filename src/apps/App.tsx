import { lazy, Suspense } from 'react';
import { boot } from '../lib/bridge';

// Each tool loads only its own code.
const views: Record<string, ReturnType<typeof lazy>> = {
  search: lazy(() => import('./Search')),
  clipboard: lazy(() => import('./Clipboard')),
  boards: lazy(() => import('./Boards')),
  canvas: lazy(() => import('./Canvas')),
  images: lazy(() => import('./Images')),
  planner: lazy(() => import('./Planner')),
  quick: lazy(() => import('./Quick')),
  storage: lazy(() => import('./Storage')),
  apps: lazy(() => import('./Apps')),
  record: lazy(() => import('./Record')),
  block: lazy(() => import('./Block')),
};
export default function App() {
  const View = views[boot.app ?? 'search'];
  return <Suspense>{<View />}</Suspense>;
}
