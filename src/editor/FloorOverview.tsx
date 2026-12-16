import { useEffect, useMemo, useRef, useState } from 'react';
import { DISASTERS } from '../components/labels';
import { useProject } from '../store/useProject';
import { floorCount, floorName, floorOffset, floorView, roomFloors } from '../sim/floors';
import { drawPlan } from './render2d';
import { simRef } from '../store/simControl';

function useImage(url: string | null) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!url) {
      setImg(null);
      return;
    }
    let cancelled = false;
    const image = new Image();
    image.onload = () => {
      if (!cancelled) setImg(image);
    };
    image.src = url;
    return () => {
      cancelled = true;
    };
  }, [url]);
  return img;
}

function FloorThumbnail({
  floor,
  active,
  people,
  onSelect,
}: {
  floor: number;
  active: boolean;
  people: number;
  onSelect: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const building = useProject((s) => s.grid);
  const version = useProject((s) => s.gridVersion);
  const rooms = useProject((s) => s.rooms);
  const background = useProject((s) => s.backgrounds[floor] ?? null);
  const bg = useImage(background);
  const bgOpacity = useProject((s) => s.bgOpacity);
  const mode = useProject((s) => s.mode);
  const results = useProject((s) => s.results);
  const simTick = useProject((s) => s.simTick);
  const scenario = useProject((s) => s.scenario);
  const floorTypes = useProject((s) => s.floorTypes);
  const floorInstances = useProject((s) => s.floorInstances);
  const instance = floorInstances.find((item) => item.floor === floor);
  const floorType = floorTypes.find((type) => type.id === instance?.typeId);
  const grid = useMemo(() => floorView(building, floor), [building, floor]);
  const offset = floorOffset(building, floor);
  const centroids = useMemo(() => new Map<number, { x: number; y: number }>(), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const scale = Math.max(1, Math.min(4, Math.floor(400 / Math.max(grid.w, grid.h))));
    const dpr = window.devicePixelRatio || 1;
    canvas.width = grid.w * scale * dpr;
    canvas.height = grid.h * scale * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D контекстът не е наличен.');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const sim = mode !== 'edit' ? simRef.current : null;
    drawPlan(ctx, {
      g: grid,
      rooms,
      cs: scale,
      bg,
      bgOpacity,
      sim,
      hazardOverlay: mode === 'run',
      heat: mode === 'results' && results ? results.heat : null,
      heatMax: results?.heatMax ?? 0,
      origin: null,
      originColor: DISASTERS[scenario.type].color,
      preview: null,
      hover: null,
      editing: false,
      selectedRoom: null,
      showRoomNames: false,
      showRoomCounts: false,
      centroids,
      cellOffset: offset,
    });
  }, [grid, version, rooms, bg, bgOpacity, mode, results, simTick, scenario.type, centroids, offset]);

  return (
    <button
      type="button"
      aria-label={`Отвори ${floorName(floor)} в 2D плана`}
      aria-current={active ? 'true' : undefined}
      onClick={onSelect}
      className={`group rounded-xl bg-surface p-3 text-left shadow-sm ring-1 transition hover:-translate-y-0.5 hover:shadow-lg ${
        active ? 'ring-2 ring-accent' : 'ring-line hover:ring-accent/50'
      }`}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-semibold text-ink">{floorName(floor)}</span>
        <span className="text-sm tabular-nums text-ink-dim">{people} души</span>
      </div>
      {floorType && (
        <p className={`mb-2 text-xs ${instance?.override ? 'text-sky-700' : 'text-ink-dim'}`}>
          {floorType.name}{instance?.override ? ' · индивидуални промени' : ''}
        </p>
      )}
      <div className="aspect-[2/1] overflow-hidden rounded-lg bg-white ring-1 ring-line">
        <canvas ref={canvasRef} className="h-full w-full object-contain" style={{ imageRendering: 'pixelated' }} />
      </div>
      <span className="mt-2 block text-xs text-ink-dim group-hover:text-accent">Отвори етажа</span>
    </button>
  );
}

export default function FloorOverview() {
  const grid = useProject((s) => s.grid);
  const rooms = useProject((s) => s.rooms);
  const gridVersion = useProject((s) => s.gridVersion);
  const activeFloor = useProject((s) => s.activeFloor);
  const set = useProject((s) => s.set);
  const floors = floorCount(grid);
  const roomFloor = useMemo(() => roomFloors(grid), [grid, gridVersion]);
  const peopleByFloor = useMemo(() => {
    const totals = Array<number>(floors).fill(0);
    for (const room of rooms) {
      const floor = roomFloor.get(room.id) ?? 0;
      totals[floor] += room.adults + room.children + room.reducedMobility;
    }
    return totals;
  }, [floors, roomFloor, rooms]);

  return (
    <div className="absolute inset-x-0 bottom-0 top-24 overflow-y-auto px-4 pb-16 pt-3">
      <div className="mb-3">
        <h2 className="font-semibold text-ink">Обзор на сградата · {floors} етажа</h2>
        <p className="text-sm text-ink-dim">Избери етаж, за да отвориш подробния 2D план.</p>
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 210px), 1fr))' }}>
        {Array.from({ length: floors }, (_, floor) => (
          <FloorThumbnail
            key={floor}
            floor={floor}
            active={floor === activeFloor}
            people={peopleByFloor[floor]}
            onSelect={() => set({ activeFloor: floor, floorOverview: false })}
          />
        ))}
      </div>
    </div>
  );
}
