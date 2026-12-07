import type { EarthquakeCoordinates, EarthquakePresetId, EarthquakeScenarioConfig } from './types';

export const DEFAULT_EARTHQUAKE_SCENARIO: EarthquakeScenarioConfig = {
  mode: 'preset',
  presetId: 'regional',
  magnitude: 6,
  depthKm: 10,
  distanceKm: 50,
  buildingLocation: null,
  epicenterLocation: null,
};

export const EARTHQUAKE_PRESETS: Array<{
  id: EarthquakePresetId;
  label: string;
  distanceKm: number;
  description: string;
}> = [
  { id: 'near', label: 'Наблизо', distanceKm: 10, description: 'M 6, дълбочина 10 km, епицентър на 10 km.' },
  { id: 'regional', label: 'Средно разстояние', distanceKm: 50, description: 'M 6, дълбочина 10 km, епицентър на 50 km.' },
  { id: 'distant', label: 'Далеч', distanceKm: 150, description: 'M 6, дълбочина 10 km, епицентър на 150 km.' },
];

export function distanceBetweenKm(a: EarthquakeCoordinates, b: EarthquakeCoordinates): number {
  const radians = Math.PI / 180;
  const lat1 = a.latitude * radians;
  const lat2 = b.latitude * radians;
  const dLat = (b.latitude - a.latitude) * radians;
  const dLon = (b.longitude - a.longitude) * radians;
  const rawH = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  const h = Math.min(1, Math.max(0, rawH));
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function epicentralDistanceKm(config: EarthquakeScenarioConfig): number {
  if (
    config.mode === 'custom' &&
    config.buildingLocation &&
    config.epicenterLocation
  ) {
    return distanceBetweenKm(config.buildingLocation, config.epicenterLocation);
  }
  return config.distanceKm;
}

/** Simplified magnitude-distance index for comparing training scenarios, not a local engineering estimate. */
export function estimateEarthquakeIntensity(config: EarthquakeScenarioConfig): number {
  const hypocentralDistance = Math.max(1, Math.hypot(epicentralDistanceKm(config), config.depthKm));
  const index = 1.5 * config.magnitude - 3.5 * Math.log10(hypocentralDistance) + 3;
  return Math.min(10, Math.max(1, index));
}

export function earthquakeIntensityLabel(index: number): string {
  if (index < 3) return 'Слабо';
  if (index < 4.5) return 'Леко';
  if (index < 6) return 'Умерено';
  if (index < 7.5) return 'Силно';
  if (index < 9) return 'Много силно';
  return 'Екстремно';
}

export function earthquakeDebrisFactor(index: number): number {
  return Math.min(2.2, Math.max(0.35, 0.25 + index * 0.18));
}
