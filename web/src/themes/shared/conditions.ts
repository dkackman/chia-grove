/**
 * Conditions shared by the outdoor scenes: weather from mempool fee pressure,
 * the visitor's local hour, and the real moon phase. Pure (no DOM, no Three).
 *
 * Weather reads fee pressure, not fill: mainnet's mempool routinely sits near
 * its cost cap with zero-fee spends, so "full" is not "contested". The fee
 * rate (mojo per unit of CLVM cost) is.
 */

/** Rate (mojo/cost) that reads as a full storm: the usual priority fee in a full mempool. */
const STORM_RATE = 5;
const GAIN = 20;

/** Mempool fees and cost (decimal strings, as on AmbientEvent) → 0 (clear) .. 1 (storm). */
export function weatherLevel(fees: string, cost: string): number {
  const f = Number(fees);
  const c = Number(cost);
  if (!Number.isFinite(f) || !Number.isFinite(c) || c <= 0 || f <= 0) return 0;
  const level = Math.log10(1 + GAIN * (f / c)) / Math.log10(1 + GAIN * STORM_RATE);
  return Math.min(1, Math.max(0, level));
}

/** Seconds for the eased level to cover ~63% of a change. */
export const WEATHER_TAU_S = 20;

/** The first reading snaps (a page opened mid-storm shows the storm); later ones ease. */
export class WeatherEase {
  private current = 0;
  private target = 0;
  private seeded = false;

  set(target: number): void {
    if (!Number.isFinite(target)) return;
    this.target = Math.min(1, Math.max(0, target));
    if (!this.seeded) {
      this.seeded = true;
      this.current = this.target;
    }
  }

  update(dt: number): void {
    if (!(dt > 0)) return;
    this.current += (this.target - this.current) * (1 - Math.exp(-dt / WEATHER_TAU_S));
  }

  get level(): number {
    return this.current;
  }
}

/** Rain begins at this weather level and is at full strength by RAIN_FULL. */
export const RAIN_START = 0.5;
export const RAIN_FULL = 0.9;

export function rainAmount(weather: number): number {
  const x = Math.min(1, Math.max(0, (weather - RAIN_START) / (RAIN_FULL - RAIN_START)));
  return x * x * (3 - 2 * x);
}

function readNumber(search: string, key: string): number | null {
  const raw = new URLSearchParams(search).get(key);
  if (raw === null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** `?weather=0..1` pins the weather (testing, demos, device checks). */
export function readWeatherOverride(search: string): number | null {
  const n = readNumber(search, "weather");
  return n !== null && n >= 0 && n <= 1 ? n : null;
}

/** `?hour=0..24` pins farm's local hour. */
export function readHourOverride(search: string): number | null {
  const n = readNumber(search, "hour");
  return n !== null && n >= 0 && n < 24 ? n : null;
}

export function localHour(date: Date): number {
  return date.getHours() + date.getMinutes() / 60 + date.getSeconds() / 3600;
}

const SYNODIC_DAYS = 29.530588853;
/** A known new moon: 2000-01-06 18:14 UTC. */
const NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14);

/** Mean lunar phase: 0 = new, 0.25 = first quarter, 0.5 = full. Within ~half a day. */
export function moonPhase(date: Date): number {
  const days = (date.getTime() - NEW_MOON_MS) / 86_400_000;
  const p = (days / SYNODIC_DAYS) % 1;
  return p < 0 ? p + 1 : p;
}

/** A scene's weather: the feed's fee pressure, eased — or a `?weather=` pin. */
export class SceneWeather {
  private readonly ease = new WeatherEase();

  constructor(private readonly override: number | null) {
    if (override !== null) this.ease.set(override);
  }

  onAmbient(fees: string, cost: string): void {
    if (this.override === null) this.ease.set(weatherLevel(fees, cost));
  }

  update(dt: number): void {
    this.ease.update(dt);
  }

  get level(): number {
    return this.ease.level;
  }
}

/** Weather level from which a sky reads as overcast: a guide names the weather, not the sun. */
export const WEATHER_SEEN = 0.4;
