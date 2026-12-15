/** Experience curve: level n needs 25 * (n - 1)^2 XP (level 2 at 25, 3 at 100, 4 at 225 ...). */
export function xpForLevel(level: number): number {
  return 25 * (level - 1) ** 2;
}

export function levelForXp(xp: number): number {
  return Math.floor(Math.sqrt(Math.max(0, xp) / 25)) + 1;
}

export const XP_REWARDS = { hatch: 10, feed: 5, play: 10 } as const;
