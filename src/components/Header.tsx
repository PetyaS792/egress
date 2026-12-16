import { useRef, useState } from 'react';
import { useProject } from '../store/useProject';
import { buildDemoSchool } from '../demo/demoSchool';
import { deserialize, serialize } from '../store/persist';
import { simRef } from '../store/simControl';
import { Btn } from './ui';
import egressIcon from '../assets/egress-icon.png';
import type { AuthUser } from '../auth/api';

export default function Header({ user, onLogout, onLogin }: { user: AuthUser | null; onLogout: () => Promise<void>; onLogin: () => void }) {
  const mode = useProject((s) => s.mode);
  const fileRef = useRef<HTMLInputElement>(null);
  const busy = mode === 'run';
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');

  const loadDemo = () => {
    if (!confirm('Да заредя демо сградата? Текущият проект ще бъде заменен.')) return;
    simRef.current = null;
    useProject.getState().loadProject({ ...buildDemoSchool(), backgrounds: [null] });
    useProject.getState().set({ view: '3d' });
  };
  const newProject = () => {
    if (!confirm('Нов празен проект? Текущият ще бъде изтрит.')) return;
    simRef.current = null;
    useProject.getState().newProject(80, 50);
  };
  const exportJson = () => {
    const s = useProject.getState();
    const data = serialize({ grid: s.grid, rooms: s.rooms, backgrounds: s.backgrounds, scenario: s.scenario, targetTime: s.targetTime, exitNames: s.exitNames, floorTypes: s.floorTypes, floorInstances: s.floorInstances });
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'egress-proekt.json';
    document.body.appendChild(a); // some browsers ignore a click on a link that is not in the page
    a.click();
    a.remove();
    // Revoking at once can cancel the download in some browsers.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const importJson = async (f: File) => {
    try {
      simRef.current = null;
      useProject.getState().loadProject(deserialize(JSON.parse(await f.text())));
    } catch (e) {
      alert(`Файлът не може да бъде зареден.${e instanceof Error ? ` ${e.message}` : ''}`);
    }
  };
  const signOut = async () => {
    setLoggingOut(true);
    setLogoutError('');
    try {
      await onLogout();
    } catch (error) {
      setLogoutError(error instanceof Error ? error.message : 'Излизането не бе успешно.');
      setLoggingOut(false);
    }
  };

  return (
    <header className="relative flex h-14 shrink-0 items-center gap-3 bg-surface px-4 after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-gradient-to-r after:from-transparent after:via-plum after:to-transparent">
      <a href="#" title="Към началната страница" className="flex items-center gap-3">
        <img src={egressIcon} alt="" className="h-7 w-auto" />
        <div className="font-display text-lg font-bold tracking-tight text-ink">Egress</div>
      </a>
      <div className="flex-1" />
      <Btn variant="ghost" onClick={loadDemo} disabled={busy}>Демо сграда</Btn>
      {user && (
        <>
          <Btn variant="ghost" onClick={newProject} disabled={busy}>Нов проект</Btn>
          <Btn variant="ghost" onClick={exportJson} disabled={busy}>Експорт</Btn>
          <Btn variant="ghost" onClick={() => fileRef.current?.click()} disabled={busy}>Импорт</Btn>
          <input ref={fileRef} type="file" accept="application/json" className="hidden" onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
          <div className="ml-1 hidden items-center gap-2 border-l border-line pl-3 md:flex" title={user.email}>
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent/10 text-sm font-bold text-accent">{user.name.trim().charAt(0).toLocaleUpperCase()}</span>
            <span className="flex max-w-36 flex-col">
              <span className="truncate text-sm font-semibold text-ink">{user.name}</span>
              <span className="truncate text-xs text-ink-dim">{user.email}</span>
            </span>
          </div>
          <Btn variant="ghost" onClick={signOut} disabled={loggingOut}>{loggingOut ? 'Излизане…' : 'Изход'}</Btn>
        </>
      )}
      {!user && <Btn variant="primary" onClick={onLogin}>Вход / регистрация</Btn>}
      {logoutError && <span role="alert" className="max-w-40 text-xs text-red-700">{logoutError}</span>}
    </header>
  );
}
