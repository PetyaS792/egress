import { lazy, Suspense, useEffect } from 'react';
import { useProject } from './store/useProject';
import { finishSimulation, simRef } from './store/simControl';
import { DT } from './sim/engine';
import Header from './components/Header';
import EditPanel from './components/EditPanel';
import ToolPanel from './components/ToolPanel';
import RunPanel from './components/RunPanel';
import ResultsPanel from './results/ResultsPanel';
import ViewToolbar from './components/ViewToolbar';
import PlanCanvas from './editor/PlanCanvas';
import FloorOverview from './editor/FloorOverview';
import ErrorBoundary, { ViewCrash } from './components/ErrorBoundary';
import type { AuthUser } from './auth/api';
import { floorCount } from './sim/floors';

const Building3D = lazy(() => import('./viz3d/Building3D'));

/** Drives the simulation with a fixed time step while in run mode. */
function useSimLoop() {
  const mode = useProject((s) => s.mode);
  const simId = useProject((s) => s.simId);
  useEffect(() => {
    if (mode !== 'run') return;
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let lastTick = 0;
    const loop = (now: number) => {
      const sim = simRef.current;
      if (!sim) return;
      const realDt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const { paused, speed } = useProject.getState();
      if (!paused) {
        acc += realDt * speed;
        let n = 0;
        while (acc >= DT && n < 400 && !sim.done) {
          sim.step(DT);
          acc -= DT;
          n++;
        }
      }
      if (now - lastTick > 100) {
        lastTick = now;
        useProject.setState((s) => ({ simTick: s.simTick + 1 }));
      }
      if (sim.done) return finishSimulation();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [mode, simId]);
}

export default function App({
  user,
  guestMode,
  onLogout,
  onLogin,
}: {
  user: AuthUser | null;
  guestMode: boolean;
  onLogout: () => Promise<void>;
  onLogin: () => void;
}) {
  const mode = useProject((s) => s.mode);
  const view = useProject((s) => s.view);
  const floorOverview = useProject((s) => s.floorOverview);
  const floors = useProject((s) => floorCount(s.grid));
  useSimLoop();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (user && (e.ctrlKey || e.metaKey) && e.key === 'z' && useProject.getState().mode === 'edit') {
        e.preventDefault();
        useProject.getState().undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [user]);

  return (
    <div className="flex h-screen flex-col bg-base text-ink">
      <Header user={user} onLogout={onLogout} onLogin={onLogin} />
      <div className="flex min-h-0 flex-1">
        <aside className={`${mode === 'results' ? 'w-96' : 'w-[22rem]'} shrink-0 overflow-y-auto border-r border-line bg-surface`}>
          {mode === 'edit' ? <EditPanel canEdit={!!user} /> : mode === 'run' ? <RunPanel /> : <ResultsPanel canEdit={!!user} />}
        </aside>
        <main className="relative min-w-0 flex-1 bg-base">
          <ViewToolbar />
          {view === '2d' ? (
            floorOverview && floors > 1 ? <FloorOverview /> : <PlanCanvas readOnly={guestMode} />
          ) : (
            <ErrorBoundary resetKey={view} fallback={() => <ViewCrash />}>
              <Suspense fallback={<div className="absolute inset-0 grid place-items-center text-sm text-ink-dim" role="status">Зареждаме 3D визуализация…</div>}>
                <Building3D />
              </Suspense>
            </ErrorBoundary>
          )}
        </main>
        {mode === 'edit' && !guestMode && (
          <aside className="w-80 shrink-0 border-l border-line bg-surface">
            <ToolPanel />
          </aside>
        )}
      </div>
    </div>
  );
}
