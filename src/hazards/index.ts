import type { DisasterType, EarthquakeScenarioConfig } from '../sim/types';
import { DEFAULT_EARTHQUAKE_SCENARIO } from '../sim/earthquake';
import type { Hazard } from './types';
import { createFire } from './fire';
import { createEarthquake } from './earthquake';
import { createFlood } from './flood';
import { createGas } from './gas';

export function createHazard(type: DisasterType, speed = 1, earthquake: EarthquakeScenarioConfig = DEFAULT_EARTHQUAKE_SCENARIO): Hazard {
  switch (type) {
    case 'fire': return createFire(speed);
    case 'earthquake': return createEarthquake(speed, earthquake);
    case 'flood': return createFlood(speed);
    case 'gas': return createGas(speed);
  }
}
