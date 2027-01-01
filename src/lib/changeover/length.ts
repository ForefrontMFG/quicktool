/**
 * Two lengths are the same when they differ by no more than the control's
 * resolution (the poller rounds to 0.001 mm; stored values keep 4 places),
 * plus a sliver for floating point. One rule for every "is it the same
 * length" question outside the machine's own match tolerance.
 */
export const SAME_LENGTH_MM = 0.0005;
const FLOAT_SLACK = 1e-9;

export const sameLength = (a: number, b: number): boolean => Math.abs(a - b) <= SAME_LENGTH_MM + FLOAT_SLACK;
