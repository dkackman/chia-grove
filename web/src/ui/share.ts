import { afterNextDraw } from "../themes/shared/after-draw.js";

export type ShareResult = "shared" | "copied+downloaded" | "copied" | "downloaded" | "cancelled";

type ShareNav = {
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data: ShareData) => boolean;
  clipboard?: { writeText(text: string): Promise<void> };
};

/** `chia-<theme>-<height>.png`, or `-live` when no block is marked. Pure. */
export function shareFileName(themeId: string, height: number | null): string {
  return `chia-${themeId}-${height ?? "live"}.png`;
}

/** A PNG of the canvas, taken right after the next drawn frame (null if the browser refuses). */
export function captureCanvas(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    afterNextDraw(() => {
      try {
        canvas.toBlob((blob) => resolve(blob), "image/png");
      } catch {
        resolve(null);
      }
    });
  });
}

function downloadBlob(blob: Blob, name: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/**
 * Share the scene: the system share sheet with the link and a picture where
 * the browser can share files (phones), otherwise copy the link and save the
 * picture. A share the viewer cancels is left at that.
 */
export async function shareScene(opts: {
  url: string;
  title: string;
  fileName: string;
  capture: () => Promise<Blob | null>;
  nav?: ShareNav;
  download?: (blob: Blob, name: string) => void;
}): Promise<ShareResult> {
  const nav: ShareNav = opts.nav ?? navigator;
  const download = opts.download ?? downloadBlob;
  const blob = await opts.capture();
  const files = blob ? [new File([blob], opts.fileName, { type: "image/png" })] : undefined;
  const data: ShareData = { url: opts.url, title: opts.title, ...(files ? { files } : {}) };

  if (nav.share && (nav.canShare?.(data) ?? !files)) {
    try {
      await nav.share(data);
      return "shared";
    } catch (err) {
      if ((err as { name?: string }).name === "AbortError") return "cancelled";
      // any other refusal: fall through to copy + download
    }
  }

  let copied = false;
  try {
    await nav.clipboard?.writeText(opts.url);
    copied = nav.clipboard !== undefined;
  } catch {
    // clipboard refused (permissions, insecure origin): the download still goes ahead
  }
  if (blob) download(blob, opts.fileName);
  if (copied) return blob ? "copied+downloaded" : "copied";
  return "downloaded";
}
