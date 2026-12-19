import { readLinkHeight } from "../../ui/deep-link.js";

/** The linked block height (shared `?height=`, or the board's own `?block=`), or null. Pure. */
export function readBlockParam(search: string): number | null {
  return readLinkHeight(search);
}

/** Reflects (or clears) the detail-mode block height in the URL, preserving other params. */
export function writeBlockParam(height: number | null): void {
  history.pushState(null, "", withBlockParam(location.href, height));
}

/** `href` with the board's `?block=` set (or removed, for null). A shared
 * `?height=` is dropped either way: `readLinkHeight` prefers it, so a stale one
 * would override the block the board just wrote. */
export function withBlockParam(href: string, height: number | null): string {
  const url = new URL(href);
  url.searchParams.delete("height");
  if (height === null) url.searchParams.delete("block");
  else url.searchParams.set("block", String(height));
  return url.toString();
}
