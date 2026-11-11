import type { ApexConfig } from "@apex/shared";

type Car = ApexConfig["car"];

/** k = mu rho ClA / (2 m): curvature below which a corner is flat out. */
export function aeroK(car: Car): number {
  return (car.mu * car.rho * car.clA) / (2 * car.massKg);
}

/** Flat-out radius 1/k (208 m with defaults). */
export function flatOutRadius(car: Car): number {
  return 1 / aeroK(car);
}

/**
 * Corner speed from m v^2 / r = mu (m g + 0.5 rho ClA v^2):
 *   v = sqrt(mu g / (1/r - k)), capped at vCap; flat out when 1/r <= k.
 * Takes |kappa| (1/m) so straights (kappa = 0) work.
 */
export function cornerSpeedFromKappa(absKappa: number, car: Car): number {
  const k = aeroK(car);
  const denom = absKappa - k;
  if (denom <= 0) return car.vCapMs;
  return Math.min(car.vCapMs, Math.sqrt((car.mu * car.g) / denom));
}

export function cornerSpeed(radiusM: number, car: Car): number {
  return cornerSpeedFromKappa(radiusM > 0 ? 1 / radiusM : Infinity, car);
}

/** Acceleration limit at speed v: min(traction, (P/v - drag) / m). */
export function accel(v: number, car: Car): number {
  const vv = Math.max(v, 1);
  const powerLimited = (car.powerW / vv - 0.5 * car.rho * car.cdA * vv * vv) / car.massKg;
  return Math.max(0, Math.min(car.aTractionMs2, powerLimited));
}

/** Constant-deceleration braking distance (m). */
export function brakingDistance(vFrom: number, vTo: number, aBrake: number): number {
  return Math.max(0, (vFrom * vFrom - vTo * vTo) / (2 * aBrake));
}

export function brakingTime(vFrom: number, vTo: number, aBrake: number): number {
  return Math.max(0, (vFrom - vTo) / aBrake);
}

export const kph = (ms: number) => ms * 3.6;
export const ms = (kphValue: number) => kphValue / 3.6;
