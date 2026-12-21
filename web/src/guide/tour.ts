/** The first-visit tour: which tags show when, and which scenes have had theirs. Pure. */

const GROUPS = [3, 2, 2];
const GROUP_S = 5;
export const SEEN_KEY = "grove.guide.seen";

/** The tags to show `elapsedS` into a tour of `ids` (most important first), or null once it's over. */
export function tourTags(ids: readonly string[], elapsedS: number): string[] | null {
  const group = Math.floor(elapsedS / GROUP_S);
  if (group >= GROUPS.length) return null;
  const from = GROUPS.slice(0, group).reduce((a, b) => a + b, 0);
  const shown = ids.slice(from, from + GROUPS[group]);
  return shown.length > 0 ? shown : null;
}

type Store = Pick<Storage, "getItem" | "setItem">;

export function readSeen(storage: Pick<Store, "getItem">): Set<string> {
  try {
    return new Set((storage.getItem(SEEN_KEY) ?? "").split(",").filter(Boolean));
  } catch {
    return new Set();
  }
}

export function markSeen(storage: Store, id: string): void {
  try {
    storage.setItem(SEEN_KEY, [...readSeen(storage).add(id)].join(","));
  } catch {
    // storage blocked: the tour plays again next time
  }
}
