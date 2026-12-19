import { readLinkHeight } from "../../ui/deep-link.js";

/** The linked block height (shared `?height=`, or the board's own `?block=`), or null. Pure. */
export function readBlockParam(search: string): number | null {
  return readLinkHeight(search);
}

/** Reflects (or clears) the detail-mode block height in the URL, preserving other params. */
export function writeBlockParam(height: number | null): void {
  const url = new URL(location.href);
  if (height === null) url.searchParams.delete("block");
  else url.searchParams.set("block", String(height));
  history.pushState(null, "", url.toString());
}
