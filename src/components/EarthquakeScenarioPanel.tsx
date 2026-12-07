import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import type { LatLngTuple } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { EarthquakeCoordinates, EarthquakeScenarioConfig } from '../sim/types';
import {
  EARTHQUAKE_PRESETS,
  earthquakeIntensityLabel,
  epicentralDistanceKm,
  estimateEarthquakeIntensity,
} from '../sim/earthquake';

const INITIAL_MAP_CENTER: LatLngTuple = [42.7, 25.3];
let lastNominatimRequestAt = 0;

interface SearchResult {
  id: number;
  label: string;
  point: EarthquakeCoordinates;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function parseSearchResults(value: unknown): SearchResult[] {
  if (!Array.isArray(value)) throw new Error('Търсачката върна невалиден отговор.');
  return value.flatMap((item) => {
    if (!isRecord(item) || typeof item.display_name !== 'string') return [];
    const latitude = Number(item.lat);
    const longitude = Number(item.lon);
    if (
      typeof item.place_id !== 'number' ||
      !Number.isInteger(item.place_id) ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      return [];
    }
    return [{ id: item.place_id, label: item.display_name, point: { latitude, longitude } }];
  });
}

function MapViewport({ center, zoom }: { center: LatLngTuple; zoom: number }) {
  const map = useMap();
  useEffect(() => {
    map.setView(center, zoom);
  }, [center, map, zoom]);
  return null;
}

function MapClick({ onPick }: { onPick: (point: EarthquakeCoordinates) => void }) {
  useMapEvents({
    click(event) {
      onPick({ latitude: event.latlng.lat, longitude: event.latlng.lng });
    },
  });
  return null;
}

export default function EarthquakeScenarioPanel({
  value,
  onChange,
}: {
  value: EarthquakeScenarioConfig;
  onChange: (value: EarthquakeScenarioConfig) => void;
}) {
  const [selecting, setSelecting] = useState<'building' | 'epicenter'>('building');
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchController = useRef<AbortController | null>(null);
  const initialFocus = value.buildingLocation ?? value.epicenterLocation;
  const [mapZoom, setMapZoom] = useState(initialFocus ? 13 : 6);
  const [mapFocus, setMapFocus] = useState<LatLngTuple>(() =>
    initialFocus ? [initialFocus.latitude, initialFocus.longitude] : INITIAL_MAP_CENTER,
  );
  const hasBothPoints = value.buildingLocation !== null && value.epicenterLocation !== null;
  const distance = epicentralDistanceKm(value);
  const mapDistance = value.mode === 'custom' && hasBothPoints;
  const intensity = estimateEarthquakeIntensity(value);
  const buildingPosition = useMemo<LatLngTuple | null>(
    () => value.buildingLocation ? [value.buildingLocation.latitude, value.buildingLocation.longitude] : null,
    [value.buildingLocation],
  );
  const epicenterPosition = useMemo<LatLngTuple | null>(
    () => value.epicenterLocation ? [value.epicenterLocation.latitude, value.epicenterLocation.longitude] : null,
    [value.epicenterLocation],
  );

  useEffect(() => () => searchController.current?.abort(), []);

  const updatePoint = (kind: 'buildingLocation' | 'epicenterLocation', point: EarthquakeCoordinates | null) => {
    const next: EarthquakeScenarioConfig = { ...value, mode: 'custom', [kind]: point };
    if (next.buildingLocation && next.epicenterLocation) {
      next.distanceKm = epicentralDistanceKm(next);
    }
    onChange(next);
  };

  const setNumber = (field: 'magnitude' | 'depthKm' | 'distanceKm', raw: string, min: number, max: number) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    onChange({ ...value, mode: 'custom', [field]: Math.max(min, Math.min(max, parsed)) });
  };

  const searchAddress = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const address = query.trim();
    if (address.length < 3) {
      setSearchError('Въведете поне 3 знака за адрес или населено място.');
      return;
    }
    searchController.current?.abort();
    const controller = new AbortController();
    searchController.current = controller;
    setSearching(true);
    setSearchError(null);
    setSearchResults([]);
    try {
      const waitMs = Math.max(0, 1000 - (Date.now() - lastNominatimRequestAt));
      if (waitMs > 0) await new Promise((resolve) => window.setTimeout(resolve, waitMs));
      if (controller.signal.aborted) return;
      lastNominatimRequestAt = Date.now();
      const url = new URL('https://nominatim.openstreetmap.org/search');
      url.search = new URLSearchParams({ q: address, format: 'jsonv2', limit: '5' }).toString();
      const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
      if (!response.ok) throw new Error(`Търсенето не успя (HTTP ${response.status}).`);
      const results = parseSearchResults(await response.json());
      if (!results.length) {
        setSearchError('Не открихме адрес. Опитайте с населено място или по-кратък адрес.');
        return;
      }
      setSearchResults(results);
    } catch (error) {
      if (controller.signal.aborted) return;
      setSearchError(error instanceof Error ? error.message : 'Търсенето на адрес не успя.');
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  };

  const selectSearchResult = (result: SearchResult) => {
    updatePoint('buildingLocation', result.point);
    setMapFocus([result.point.latitude, result.point.longitude]);
    setMapZoom(15);
    setSearchResults([]);
    setSearchError(null);
  };

  return (
    <div className="mt-3 space-y-3 rounded-lg bg-raised p-3">
      <div className="grid grid-cols-2 gap-1 rounded-md bg-surface p-1">
        <button
          type="button"
          onClick={() => onChange({ ...value, mode: 'preset' })}
          aria-pressed={value.mode === 'preset'}
          className={`rounded-md px-2 py-1.5 text-sm font-medium ${value.mode === 'preset' ? 'bg-accent text-white' : 'text-ink hover:bg-raised'}`}
        >
          Готов сценарий
        </button>
        <button
          type="button"
          onClick={() => onChange({ ...value, mode: 'custom' })}
          aria-pressed={value.mode === 'custom'}
          className={`rounded-md px-2 py-1.5 text-sm font-medium ${value.mode === 'custom' ? 'bg-accent text-white' : 'text-ink hover:bg-raised'}`}
        >
          Персонален
        </button>
      </div>

      {value.mode === 'preset' ? (
        <div className="space-y-2">
          {EARTHQUAKE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              aria-pressed={value.presetId === preset.id}
              onClick={() => onChange({
                ...value,
                mode: 'preset',
                presetId: preset.id,
                magnitude: 6,
                depthKm: 10,
                distanceKm: preset.distanceKm,
              })}
              className={`w-full rounded-md px-3 py-2 text-left ring-1 ${value.presetId === preset.id ? 'bg-accent/10 ring-accent' : 'bg-surface ring-line hover:bg-base'}`}
            >
              <span className="block font-medium text-ink">{preset.label}</span>
              <span className="mt-0.5 block text-xs text-ink-dim">{preset.description}</span>
            </button>
          ))}
          <p className="text-xs text-ink-dim">Готовите варианти имат еднакъв магнитуд и дълбочина, за да се сравни влиянието на разстоянието.</p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-sm text-ink-dim">
              Магнитуд (M)
              <input
                type="number"
                min={3}
                max={9.5}
                step={0.1}
                value={value.magnitude}
                onChange={(event) => setNumber('magnitude', event.target.value, 3, 9.5)}
                className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-ink"
              />
            </label>
            <label className="text-sm text-ink-dim">
              Дълбочина (km)
              <input
                type="number"
                min={0}
                max={700}
                step={1}
                value={value.depthKm}
                onChange={(event) => setNumber('depthKm', event.target.value, 0, 700)}
                className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-ink"
              />
            </label>
          </div>

          <form onSubmit={searchAddress} className="space-y-1.5">
            <label htmlFor="earthquake-building-address" className="block text-sm text-ink-dim">Намери сградата по адрес</label>
            <div className="flex gap-1.5">
              <input
                id="earthquake-building-address"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Адрес или населено място"
                className="min-w-0 flex-1 rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-ink"
              />
              <button type="submit" disabled={searching} className="rounded-md bg-surface px-2 text-sm font-medium text-ink ring-1 ring-line disabled:opacity-50">
                {searching ? 'Търси…' : 'Търси'}
              </button>
            </div>
          </form>

          {searchError && <p role="status" className="text-xs text-red-600">{searchError}</p>}
          {searchResults.length > 0 && (
            <ul className="max-h-28 space-y-1 overflow-y-auto">
              {searchResults.map((result) => (
                <li key={result.id}>
                  <button type="button" onClick={() => selectSearchResult(result)} className="w-full rounded bg-surface px-2 py-1.5 text-left text-xs text-ink hover:bg-base">
                    {result.label}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="grid grid-cols-2 gap-1 rounded-md bg-surface p-1">
            <button
              type="button"
              onClick={() => setSelecting('building')}
              aria-pressed={selecting === 'building'}
              className={`rounded px-2 py-1.5 text-xs font-medium ${selecting === 'building' ? 'bg-accent text-white' : 'text-ink'}`}
            >
              Избери сграда
            </button>
            <button
              type="button"
              onClick={() => setSelecting('epicenter')}
              aria-pressed={selecting === 'epicenter'}
              className={`rounded px-2 py-1.5 text-xs font-medium ${selecting === 'epicenter' ? 'bg-amber-700 text-white' : 'text-ink'}`}
            >
              Избери епицентър
            </button>
          </div>
          <p className="text-xs text-ink-dim">Изберете режим и щракнете върху картата, за да поставите или уточните маркера.</p>

          <MapContainer center={mapFocus} zoom={6} scrollWheelZoom className="z-0 h-52 w-full rounded-md">
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            <MapViewport center={mapFocus} zoom={mapZoom} />
            <MapClick onPick={(point) => updatePoint(selecting === 'building' ? 'buildingLocation' : 'epicenterLocation', point)} />
            {buildingPosition && (
              <CircleMarker center={buildingPosition} radius={8} pathOptions={{ color: '#2563eb', fillColor: '#3b82f6', fillOpacity: 0.9 }}>
                <Tooltip permanent direction="top">Сграда</Tooltip>
              </CircleMarker>
            )}
            {epicenterPosition && (
              <CircleMarker center={epicenterPosition} radius={8} pathOptions={{ color: '#b45309', fillColor: '#f59e0b', fillOpacity: 0.9 }}>
                <Tooltip permanent direction="top">Епицентър</Tooltip>
              </CircleMarker>
            )}
            {buildingPosition && epicenterPosition && (
              <Polyline positions={[buildingPosition, epicenterPosition]} pathOptions={{ color: '#475569', dashArray: '5 5' }} />
            )}
          </MapContainer>
          <div className="flex items-center justify-between gap-2 text-xs text-ink-dim">
            <span>{mapDistance ? 'Разстояние по права линия' : 'Използвано разстояние'}: {distance.toFixed(1)} km</span>
            {value.buildingLocation && (
              <button type="button" onClick={() => updatePoint('buildingLocation', null)} className="underline">Изчисти сградата</button>
            )}
          </div>
          {value.epicenterLocation && (
            <button type="button" onClick={() => updatePoint('epicenterLocation', null)} className="text-xs text-ink-dim underline">
              Изчисти епицентъра
            </button>
          )}
          {!hasBothPoints && (
            <label className="block text-sm text-ink-dim">
              Разстояние, ако не избирате и двата маркера (km)
              <input
                type="number"
                min={0.1}
                max={20000}
                step={0.1}
                value={value.distanceKm}
                onChange={(event) => setNumber('distanceKm', event.target.value, 0.1, 20000)}
                className="mt-1 w-full rounded-md border border-line bg-surface px-2 py-1.5 text-ink"
              />
            </label>
          )}
          <p className="text-xs text-ink-dim">Търсенето изпраща въведения адрес до OpenStreetMap Nominatim; картата зарежда картографски плочки от OpenStreetMap.</p>
        </div>
      )}

      <div className="rounded-md border border-line bg-surface px-3 py-2">
        <div className="text-sm font-medium text-ink">
          Ориентировъчна сила: {earthquakeIntensityLabel(intensity)} ({intensity.toFixed(1)}/10)
        </div>
        <p className="mt-1 text-xs text-ink-dim">
          Приблизителен учебен индекс според магнитуд, дълбочина и разстояние. Не е прогноза, официална сеизмична оценка или оценка на конструкцията.
        </p>
      </div>
    </div>
  );
}
