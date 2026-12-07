import { AGENT_STATE as S, type DisasterType } from '../sim/types';
import type { Simulation } from '../sim/engine';
import { cellFloor, floorCount, floorName, roomFloors } from '../sim/floors';
import { exitKey, exitLabel } from '../sim/grid';
import { buildRecommendations, type Recommendation } from './recommendations';
import { comparisonKey as makeComparisonKey } from './comparison';

export interface RoomResult {
  roomId: number;
  name: string;
  /** Floor the room is on (0 = ground floor). */
  floor: number;
  people: number;
  evacuated: number;
  /** Time until the last person of the room got out (null if someone did not). */
  time: number | null;
  exitId: string | null;
  exitType: ExitRouteType | null;
  exitName: string;
}

export type ExitRouteType = 'exit' | 'stairs';

export interface ExitReference {
  id: string;
  type: ExitRouteType;
  name: string;
}

export interface ExitUsage extends ExitReference {
  count: number;
  share: number;
}

/** What the run was made with, so a report can be read (and repeated) without the project open. */
export interface ResultsMeta {
  seed: number;
  spreadSpeed: number;
  /** Where the hazard started, in words. */
  origin: string;
  floors: number;
  children: number;
  adults: number;
  reduced: number;
}

export interface SimResults {
  disaster: DisasterType;
  /** Exact signature of the building and room layout that was simulated. */
  planHash: string;
  /** Exact plan and scenario signature; only identical runs can be compared. */
  comparisonKey: string;
  /** Time of the LAST person who got out. Only a real evacuation time when `trapped` is 0. */
  totalTime: number;
  total: number;
  evacuated: number;
  trapped: number;
  rooms: RoomResult[];
  exits: ExitUsage[];
  heat: Float32Array;
  heatMax: number;
  hotspot: { cell: number; wait: number } | null;
  recommendations: Recommendation[];
  meta: ResultsMeta;
}

export const STAIRS_EXIT_NAME = 'Стълби (нагоре)';
export const STAIRS_EXIT_ID = 'stairs';

function exitReference(sim: Simulation, exitId: number): ExitReference | null {
  if (exitId === -1) return { id: STAIRS_EXIT_ID, type: 'stairs', name: STAIRS_EXIT_NAME };
  const exit = sim.exits[exitId];
  if (!exit) return null;
  const key = exitKey(sim.g, exit);
  return {
    id: `exit:${key}`,
    type: 'exit',
    name: exitLabel(exit, sim.exitNames[key]?.trim() || `Изход ${exit.name}`),
  };
}

export function exitName(sim: Simulation, exitId: number) {
  return exitReference(sim, exitId)?.name ?? 'Изход ?';
}

function hashByte(hash: number, byte: number) {
  return Math.imul(hash ^ (byte & 0xff), 0x01000193) >>> 0;
}

function hashUint32(hash: number, value: number) {
  hash = hashByte(hash, value);
  hash = hashByte(hash, value >>> 8);
  hash = hashByte(hash, value >>> 16);
  return hashByte(hash, value >>> 24);
}

function hashString(hash: number, value: string) {
  hash = hashUint32(hash, value.length);
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    hash = hashByte(hash, code);
    hash = hashByte(hash, code >>> 8);
  }
  return hash;
}

function planHash(sim: Simulation) {
  const { g } = sim;
  let hash = 0x811c9dc5;
  hash = hashUint32(hash, g.w);
  hash = hashUint32(hash, g.h);
  hash = hashUint32(hash, g.floors ?? 1);
  hash = hashUint32(hash, g.floorH ?? g.h);
  hash = hashUint32(hash, g.cells.length);
  for (const cell of g.cells) hash = hashByte(hash, cell);
  hash = hashUint32(hash, g.rooms.byteLength);
  const roomBytes = new Uint8Array(g.rooms.buffer, g.rooms.byteOffset, g.rooms.byteLength);
  for (const byte of roomBytes) hash = hashByte(hash, byte);
  hash = hashUint32(hash, g.stairDir.length);
  for (const direction of g.stairDir) hash = hashByte(hash, direction);

  const rooms = sim.rooms.slice().sort((a, b) => a.id - b.id);
  hash = hashUint32(hash, rooms.length);
  for (const room of rooms) {
    hash = hashUint32(hash, room.id);
    hash = hashString(hash, room.name);
    hash = hashUint32(hash, room.children);
    hash = hashUint32(hash, room.adults);
    hash = hashUint32(hash, room.reducedMobility);
  }
  return `${g.w}x${g.h}:${g.floors ?? 1}:${g.floorH ?? g.h}:${hash.toString(16).padStart(8, '0')}`;
}

export function computeResults(sim: Simulation, targetTime: number): SimResults {
  const { agents } = sim;
  const evac = agents.filter((a) => a.state === S.EVACUATED);
  const totalTime = evac.reduce((m, a) => Math.max(m, a.exitTime), 0);

  const exitCounts = new Map<number, number>();
  for (const a of evac) exitCounts.set(a.exitId, (exitCounts.get(a.exitId) ?? 0) + 1);
  const exits: ExitUsage[] = sim.exits.map((e) => {
    const ref = exitReference(sim, e.id)!;
    const count = exitCounts.get(e.id) ?? 0;
    return { ...ref, count, share: evac.length ? count / evac.length : 0 };
  });
  if (exitCounts.has(-1)) {
    const ref = exitReference(sim, -1)!;
    const count = exitCounts.get(-1)!;
    exits.push({ ...ref, count, share: count / evac.length });
  }

  const roomOnFloor = roomFloors(sim.g);
  const rooms: RoomResult[] = sim.rooms
    .map((room) => {
      const ra = agents.filter((a) => a.room === room.id);
      const re = ra.filter((a) => a.state === S.EVACUATED);
      const usage = new Map<number, number>();
      for (const a of re) usage.set(a.exitId, (usage.get(a.exitId) ?? 0) + 1);
      const main = [...usage.entries()].sort((a, b) => b[1] - a[1])[0];
      const mainRoute = main ? exitReference(sim, main[0]) : null;
      return {
        roomId: room.id,
        name: room.name,
        floor: roomOnFloor.get(room.id) ?? 0,
        people: ra.length,
        evacuated: re.length,
        time: ra.length && re.length === ra.length ? Math.max(...re.map((a) => a.exitTime)) : null,
        exitId: mainRoute?.id ?? null,
        exitType: mainRoute?.type ?? null,
        exitName: main ? exitName(sim, main[0]) : '-',
      };
    })
    .filter((r) => r.people > 0);

  let heatMax = 0;
  let hot = -1;
  for (let i = 0; i < sim.heat.length; i++)
    if (sim.heat[i] > heatMax) {
      heatMax = sim.heat[i];
      hot = i;
    }

  const o = sim.hazard.origin;
  let origin = 'не е определена';
  if (o >= 0 && o < sim.g.cells.length) {
    const rid = sim.g.rooms[o];
    const rname = rid >= 0 ? sim.rooms.find((x) => x.id === rid)?.name : undefined;
    const where = rname ? `стая ${rname}` : 'коридор или общо пространство';
    origin = floorCount(sim.g) > 1 ? `${floorName(cellFloor(sim.g, o))}, ${where}` : where;
  }
  const meta: ResultsMeta = {
    seed: sim.scenario.seed,
    spreadSpeed: sim.scenario.spreadSpeed,
    origin,
    floors: floorCount(sim.g),
    children: agents.filter((a) => a.kind === 'child').length,
    adults: agents.filter((a) => a.kind === 'adult').length,
    reduced: agents.filter((a) => a.kind === 'reduced').length,
  };

  const planSignature = planHash(sim);
  const comparisonKey = makeComparisonKey(planSignature, sim.scenario);
  const res: SimResults = {
    disaster: sim.scenario.type,
    planHash: planSignature,
    comparisonKey,
    totalTime,
    total: agents.length,
    evacuated: evac.length,
    trapped: agents.length - evac.length,
    rooms,
    exits,
    heat: sim.heat.slice(),
    heatMax,
    hotspot: hot >= 0 ? { cell: hot, wait: heatMax } : null,
    recommendations: [],
    meta,
  };
  res.recommendations = buildRecommendations(sim, res, targetTime);
  return res;
}
