import type { PitTimeLoss } from "@apex/shared";
import { ms } from "../physics/cornerSpeed";

/** Time to cover a pit lane of `lengthM` at a constant limit. 400 m: 24.0 s at 60, 18.0 s at 80. */
export function pitLaneTime(lengthM: number, limitKph: number): number {
  return lengthM / ms(limitKph);
}

/** Entry deceleration distance (SPEC 8.5 step 3): braking distance x safety factor. 300 -> 80: 80.6 x 1.5 = 121 m. */
export function entryDecelDistance(vFromMs: number, pitKph: number, aBrake: number, factor: number): number {
  const vp = ms(pitKph);
  return (Math.max(0, vFromMs * vFromMs - vp * vp) / (2 * aBrake)) * factor;
}

/** Exit acceleration distance from the pit limit to a target speed. 80 -> 150 km/h at 12 m/s^2 = 51.8 m. */
export function exitAccelDistance(pitKph: number, targetKph: number, accel: number): number {
  const v0 = ms(pitKph);
  const v1 = ms(targetKph);
  const tAcc = (v1 - v0) / accel;
  return ((v0 + v1) / 2) * tAcc;
}

/**
 * pitLoss = (L/v_pit - L/v_local) + t_stationary + t_accel_decel   (SPEC 8.5 step 8)
 * The accel/decel term is the extra time spent slowing to and recovering from the limit:
 * (v - vp)^2 / (2 a v) for each transition.
 */
export function pitTimeLoss(opts: {
  totalLengthM: number;
  vLocalMs: number;
  limitKph: number;
  stationaryS: number;
  aBrake: number;
  aExit: number;
}): PitTimeLoss {
  const vp = ms(opts.limitKph);
  const v = Math.max(opts.vLocalMs, vp);
  const laneOnlyLossS = opts.totalLengthM / vp - opts.totalLengthM / v;
  const accelDecelS = (v - vp) ** 2 / (2 * opts.aBrake * v) + (v - vp) ** 2 / (2 * opts.aExit * v);
  const totalS = laneOnlyLossS + opts.stationaryS + accelDecelS;
  const savingIfRaisedS = opts.limitKph < 80 ? pitLaneTime(opts.totalLengthM, opts.limitKph) - pitLaneTime(opts.totalLengthM, 80) : 0;
  return { totalLengthM: opts.totalLengthM, laneOnlyLossS, stationaryS: opts.stationaryS, accelDecelS, totalS, savingIfRaisedS };
}
