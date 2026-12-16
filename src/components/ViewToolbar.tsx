import { useProject } from '../store/useProject';
import { AGENT_COLORS, AGENT_LABELS, FOLLOW_COLOR, TRAPPED_COLOR } from './labels';
import type { AgentKind } from '../sim/types';
import { floorCount, floorName } from '../sim/floors';
import { SliderField } from './ui';

const seg = (active: boolean, disabled = false) =>
  `px-3 py-1.5 text-sm font-medium transition ${
    disabled ? 'text-ink-dim opacity-40 cursor-not-allowed' : active ? 'bg-accent text-white' : 'text-ink-dim hover:bg-black/5 hover:text-ink'
  }`;

const legendKinds = Object.keys(AGENT_COLORS) as AgentKind[];
const MAX_CAMERA_ZOOM = 8;

export default function ViewToolbar() {
  const view = useProject((s) => s.view);
  const lowWalls = useProject((s) => s.lowWalls);
  const preset = useProject((s) => s.camera.preset);
  const selectedRoom = useProject((s) => s.selectedRoom);
  const mode = useProject((s) => s.mode);
  const floors = useProject((s) => floorCount(s.grid));
  const activeFloor = useProject((s) => s.activeFloor);
  const floorOverview = useProject((s) => s.floorOverview);
  const explode = useProject((s) => s.explode);
  const layout = useProject((s) => s.layout);
  const onlyActive = useProject((s) => s.onlyActiveFloor);
  const cameraZoom = useProject((s) => s.cameraZoom);
  const set = useProject((s) => s.set);
  const setCamera = useProject((s) => s.setCamera);

  return (
    <>
      <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex flex-wrap justify-center gap-2 px-2">
        <div className="pointer-events-auto flex max-w-full flex-wrap justify-center overflow-hidden rounded-lg bg-surface/95 shadow-lg shadow-black/10 ring-1 ring-line backdrop-blur">
          <button type="button" className={seg(view === '2d')} onClick={() => set({ view: '2d' })}>2D план</button>
          <button type="button" className={seg(view === '3d')} onClick={() => set({ view: '3d' })}>3D сграда</button>
        </div>
        <div className="pointer-events-auto flex max-w-full flex-wrap justify-center overflow-hidden rounded-lg bg-surface/95 shadow-lg shadow-black/10 ring-1 ring-line backdrop-blur">
          <button type="button" className={seg(preset === 'iso', view !== '3d')} disabled={view !== '3d'} onClick={() => setCamera('iso')}>
            Изометрия
          </button>
          <button type="button" className={seg(preset === 'top', view !== '3d')} disabled={view !== '3d'} onClick={() => setCamera('top')}>
            Отгоре
          </button>
          <button
            type="button"
            className={seg(preset === 'follow', view !== '3d' || selectedRoom === null)}
            disabled={view !== '3d' || selectedRoom === null}
            title={view !== '3d' ? 'Само в 3D изглед' : selectedRoom === null ? 'Избери стая първо' : 'Камерата следва стаята, а хората в нея са в бяло'}
            onClick={() => setCamera('follow')}
          >
            Следи стая
          </button>
          <button type="button" className={seg(lowWalls, view !== '3d')} disabled={view !== '3d'} onClick={() => set({ lowWalls: !lowWalls })}>
            Срежи стените
          </button>
        </div>
        <div className="pointer-events-auto flex overflow-hidden rounded-lg bg-surface/95 shadow-lg shadow-black/10 ring-1 ring-line backdrop-blur">
          <button
            type="button"
            className={seg(false, view !== '3d' || cameraZoom <= 0.75)}
            disabled={view !== '3d' || cameraZoom <= 0.75}
            aria-label="Намали мащаба"
            title="Намали мащаба"
            onClick={() => set({ cameraZoom: Math.max(0.75, Number((cameraZoom - 0.25).toFixed(2))) })}
          >
            −
          </button>
          <button
            type="button"
            className={seg(false, view !== '3d' || cameraZoom >= MAX_CAMERA_ZOOM)}
            disabled={view !== '3d' || cameraZoom >= MAX_CAMERA_ZOOM}
            aria-label="Увеличи мащаба"
            title="Увеличи мащаба"
            onClick={() => set({ cameraZoom: Math.min(MAX_CAMERA_ZOOM, Number((cameraZoom + 0.25).toFixed(2))) })}
          >
            +
          </button>
          <button
            type="button"
            className={seg(false, view !== '3d')}
            disabled={view !== '3d'}
            aria-label="Покажи цялата сграда"
            title="Покажи цялата сграда"
            onClick={() => set({
              onlyActiveFloor: false,
              explode: 0,
              cameraZoom: 1,
              camera: { preset: 'iso', n: useProject.getState().camera.n + 1 },
            })}
          >
            Цяла сграда
          </button>
        </div>
      </div>
      {floors > 1 && (
        <div className="pointer-events-none absolute inset-x-0 top-16 z-10 flex max-w-full flex-wrap justify-center gap-2 px-2">
          <label className="pointer-events-auto flex items-center gap-2 rounded-lg bg-surface/95 px-3 py-1.5 text-sm text-ink-dim shadow-lg shadow-black/10 ring-1 ring-line backdrop-blur">
            <span>Етаж</span>
            <select
              aria-label="Избери етаж"
              value={activeFloor}
              onChange={(e) => set({ activeFloor: Number(e.target.value) })}
              className="max-w-40 rounded-md border border-line bg-surface px-2 py-1 font-medium text-ink"
              title={view === '3d' ? 'Избери етаж за разглеждане или редактиране' : undefined}
            >
              {Array.from({ length: floors }, (_, f) => (
                <option key={f} value={f}>{floorName(f)}</option>
              ))}
            </select>
          </label>
          {view === '3d' && (
            <div className="pointer-events-auto flex min-w-0 max-w-full flex-wrap items-center justify-center gap-3 rounded-lg bg-surface/95 px-3 py-1.5 text-sm text-ink-dim shadow-lg shadow-black/10 ring-1 ring-line backdrop-blur">
              {floors > 1 && <>
              <div className="flex max-w-full flex-wrap justify-center overflow-hidden rounded-md ring-1 ring-line">
                <button type="button" className={seg(layout === 'spread')} onClick={() => set({ layout: 'spread', cameraZoom: 1, camera: { preset: 'iso', n: useProject.getState().camera.n + 1 } })} title="Етажите са на земята в компактна решетка">
                  Един до друг
                </button>
                <button type="button" className={seg(layout === 'stack')} onClick={() => set({ layout: 'stack', cameraZoom: 1, camera: { preset: 'iso', n: useProject.getState().camera.n + 1 } })} title="Етажите са един върху друг като в истинска сграда">
                  Като сграда
                </button>
              </div>
              {layout === 'stack' && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  Раздалечи
                  <SliderField label="Раздалечи етажите" min={0} max={8} step={0.5} value={explode} onChange={(value) => set({ explode: value })} className="w-48" />
                </div>
              )}
              <button
                type="button"
                className={`rounded-md px-2 py-0.5 font-medium transition ${onlyActive ? 'bg-accent text-white' : 'hover:bg-black/5 hover:text-ink'}`}
                title={onlyActive ? 'Покажи всички етажи' : 'Приближи избрания етаж'}
                onClick={() => set({ onlyActiveFloor: !onlyActive, cameraZoom: 1 })}
              >
                {onlyActive ? 'Всички етажи' : 'Разгледай етажа'}
              </button>
              </>}
            </div>
          )}
          {view === '2d' && (
            <button
              type="button"
              aria-pressed={floorOverview}
              className={`pointer-events-auto rounded-lg bg-surface/95 px-3 py-1.5 text-sm font-medium shadow-lg shadow-black/10 ring-1 ring-line backdrop-blur ${floorOverview ? 'bg-accent text-white' : 'text-ink-dim hover:text-ink'}`}
              onClick={() => set({ floorOverview: !floorOverview })}
            >
              {floorOverview ? 'План на етажа' : 'Обзор на етажите'}
            </button>
          )}
        </div>
      )}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex flex-wrap gap-3 rounded-lg bg-surface/95 px-3 py-2 text-xs text-ink-dim shadow-lg shadow-black/10 ring-1 ring-line backdrop-blur">
        {legendKinds.map((k) => (
          <span key={k} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: AGENT_COLORS[k] }} />{AGENT_LABELS[k]}</span>
        ))}
        {preset === 'follow' && selectedRoom !== null && (
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full ring-1 ring-ink-dim" style={{ background: FOLLOW_COLOR }} />Следена стая</span>
        )}
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: TRAPPED_COLOR }} />В опасност</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-green-600" />Изход</span>
        {mode === 'results' && (
          <span className="flex items-center gap-1.5">
            Чакане: <span className="h-2.5 w-16 rounded-sm" style={{ background: 'linear-gradient(90deg,#22c55e,#facc15,#dc2626)' }} />
          </span>
        )}
      </div>
    </>
  );
}
