import { describe, expect, it } from 'vitest';
import { C, type Room } from './types';
import { createGrid } from './grid';
import {
  buildPortals,
  captureFloorGeometry,
  floorCount,
  floorOffset,
  materializeFloorTypes,
  normalizeFloorMetadata,
  stairIssues,
  type FloorInstance,
  type FloorType,
} from './floors';
import { deserialize, serialize } from '../store/persist';

describe('floor types', () => {
  it('creates 20 floor instances from four shared templates and rebuilds portals', () => {
    const grid = createGrid(12, 12, 20);
    const stairX = 5;
    const stairY = 5;
    for (let f = 0; f < 20; f++) {
      const offset = floorOffset(grid, f);
      grid.cells[offset + stairY * grid.w + stairX] = C.STAIRS;
    }
    const geometryA = captureFloorGeometry(grid, [], 0, null);
    const types: FloorType[] = [
      { id: 'A', name: 'Тип A', geometry: geometryA },
      { id: 'B', name: 'Тип B', geometry: geometryA },
      { id: 'C', name: 'Тип C', geometry: geometryA },
      { id: 'D', name: 'Тип D', geometry: geometryA },
    ];
    const instances: FloorInstance[] = Array.from({ length: 20 }, (_, f) => ({
      floor: f,
      typeId: f <= 2 ? 'A' : f <= 14 ? 'B' : f <= 18 ? 'C' : 'D',
      override: false,
    }));

    const materialized = materializeFloorTypes(grid, types, instances);
    expect(floorCount(materialized.grid)).toBe(20);
    expect(materialized.grid.cells.length).toBe(grid.cells.length);
    expect(stairIssues(materialized.grid)).toHaveLength(0);

    const portals = buildPortals(materialized.grid);
    expect(portals).not.toBeNull();
  });

  it('keeps an override independent from template changes', () => {
    const grid = createGrid(8, 8, 2);
    const rooms: Room[] = [];
    const geometry = captureFloorGeometry(grid, rooms, 0, null);
    const types: FloorType[] = [{ id: 'base', name: 'Базов', geometry }];
    const instances: FloorInstance[] = [
      { floor: 0, typeId: 'base', override: false },
      { floor: 1, typeId: 'base', override: false },
    ];

    const overrideGeometry = {
      ...geometry,
      cells: [...geometry.cells],
    };
    overrideGeometry.cells[5] = C.WALL;
    instances[1] = {
      floor: 1,
      typeId: 'base',
      override: true,
      overrideGeometry,
    };

    const materialized = materializeFloorTypes(grid, types, instances);
    expect(materialized.grid.cells[floorOffset(materialized.grid, 1) + 5]).toBe(C.WALL);

    const changedGeometry = { ...geometry, cells: geometry.cells.map(() => C.FLOOR) };
    const changedTypes = [{ ...types[0], geometry: changedGeometry }];
    const afterTemplateChange = materializeFloorTypes(grid, changedTypes, instances);
    expect(afterTemplateChange.grid.cells[floorOffset(afterTemplateChange.grid, 1) + 5]).toBe(C.WALL);
  });

  it('does not create portals between mismatched stairs', () => {
    const grid = createGrid(8, 8, 2);
    const lower = floorOffset(grid, 0) + 3;
    const upper = floorOffset(grid, 1) + 4;
    grid.cells[lower] = C.STAIRS;
    grid.cells[upper] = C.STAIRS;
    const portals = buildPortals(grid);
    expect(portals?.up[lower]).toBe(-1);
    expect(portals?.down[upper]).toBe(-1);
    expect(stairIssues(grid).length).toBeGreaterThan(0);
  });

  it('migrates old projects and round-trips floor type metadata', () => {
    const grid = createGrid(6, 6, 2);
    const rooms: Room[] = [];
    const metadata = normalizeFloorMetadata(grid, rooms, [null, null]);
    expect(metadata.floorTypes).toHaveLength(2);
    expect(metadata.floorInstances).toHaveLength(2);

    const project = serialize({
      grid,
      rooms,
      backgrounds: [null, null],
      floorTypes: metadata.floorTypes,
      floorInstances: metadata.floorInstances,
    });
    const restored = deserialize(JSON.parse(JSON.stringify(project)));
    expect(restored.floorTypes?.length).toBe(2);
    expect(restored.floorInstances?.length).toBe(2);
  });
});
