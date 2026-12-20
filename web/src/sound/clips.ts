/**
 * Loads recorded clips from `public/sounds/` into AudioBuffers. A clip that
 * fails to fetch or decode is just missing (its calls stay silent); nothing
 * throws, nothing is logged.
 */
export const SOUNDS_PATH = "/sounds/";

export async function loadClips(
  ctx: BaseAudioContext,
  names: string[],
  fetchImpl: typeof fetch = fetch
): Promise<Map<string, AudioBuffer>> {
  const out = new Map<string, AudioBuffer>();
  await Promise.all(
    names.map(async (name) => {
      try {
        const res = await fetchImpl(`${SOUNDS_PATH}${name}.mp3`);
        if (!res.ok) return;
        out.set(name, await ctx.decodeAudioData(await res.arrayBuffer()));
      } catch {
        // missing or undecodable: that clip stays silent
      }
    })
  );
  return out;
}
