/**
 * Framing for narrow (portrait) viewports. A perspective camera's vertical FOV
 * is fixed, so its horizontal field shrinks with the aspect ratio and a scene
 * composed for a landscape window loses its sides on a phone. `portraitFit`
 * says how much wider the view must get to keep the horizontal field it has at
 * `refAspect`, split between widening the FOV and backing the camera away —
 * all-FOV distorts, all-dolly pushes the scene into the fog.
 */
export interface PortraitFit {
  /** Vertical FOV (degrees) to use at this aspect. */
  fov: number;
  /** Multiplier for the camera's distance from its look target. */
  distance: number;
  /** Multiplier for the camera's height above its look target: more than
   *  `distance`, so a ground scene is seen from steeper and fills the tall
   *  frame instead of lying in a band across its middle. */
  height: number;
}

const MAX_FOV = 80;

export function portraitFit(baseFovDeg: number, aspect: number, refAspect = 1.15): PortraitFit {
  const widen = Math.max(1, refAspect / aspect);
  if (widen === 1) return { fov: baseFovDeg, distance: 1, height: 1 };
  const share = Math.sqrt(widen);
  const halfTan = Math.tan((baseFovDeg * Math.PI) / 360);
  const fov = Math.min(MAX_FOV, (Math.atan(halfTan * share) * 360) / Math.PI);
  // whatever the (capped) FOV didn't cover, the dolly does
  const got = Math.tan((fov * Math.PI) / 360) / halfTan;
  const distance = widen / got;
  return { fov, distance, height: distance * widen ** 0.45 };
}

/** Apply `portraitFit` to a camera whenever its aspect changes; returns the
 *  current fit (one reused object). Call each frame (cheap: recomputes on change). */
export function createPortraitFraming(
  camera: { fov: number; aspect: number; updateProjectionMatrix(): void },
  refAspect?: number
): () => PortraitFit {
  const baseFov = camera.fov;
  let lastAspect = NaN;
  let fit: PortraitFit = { fov: baseFov, distance: 1, height: 1 };
  return () => {
    if (camera.aspect !== lastAspect) {
      lastAspect = camera.aspect;
      fit = portraitFit(baseFov, camera.aspect, refAspect);
      camera.fov = fit.fov;
      camera.updateProjectionMatrix();
    }
    return fit;
  };
}
