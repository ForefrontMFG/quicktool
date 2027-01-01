/** "1 RTA", "2 RTAs", "0 cutters". */
export function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}
