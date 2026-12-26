# Conditions (weather + day/night) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fee-pressure weather in grove, farm and mine; real-clock light in farm; the real moon phase in grove.

**Architecture:**

- **Pure core:** a pure `themes/shared/conditions.ts` holds the signal, the easing, the clock, the moon and the URL overrides.
- **Rain:** a shared instanced `themes/shared/rain.ts`.
- **Themes:** each theme feeds its existing sky/mist modules through new setters.
- **Demo:** the demo gets its own seeded PRNG so new scene objects stop shifting its data.

**Tech Stack:** TypeScript, Three.js, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-19-conditions-design.md`

## Global Constraints

These apply to every task:

- Midday farm (`?hour=12`) and clear weather (`w = 0`) must render exactly today's look: no uniform change when the inputs are at their defaults.
- Weather never overrides an existing mapping: signal-lost overcast, grove's moon brightness, and the mempool → fireflies, hens and torches.
- Every Three object is created at scene construction, never lazily.
- New randomness in a theme uses `mulberry32`, never `Math.random`.
- Reduced motion: no rain.

## Review Focus

- **Bad ambient values:** cost `"0"`, non-numeric strings and fees greater than cost must give a finite level in [0, 1]. Pinned in Task 1.
- **First reading snaps; later readings ease.** A reconnect's ambient must not re-snap mid-session. Pinned in Task 1.
- **Overrides:** `?weather=` and `?hour=` out of range or non-numeric are ignored. Pinned in Task 1.
- **Farm hour wrap:** 23.9 → 0.1 is continuous across midnight. Pinned in Task 4.
- **Rain in a hidden tab, and a quality drop while raining:** the count halves without re-creating anything. Pinned in Task 2.

---

### Task 1: Pure conditions core + demo PRNG + demo fees

**Files:**

- Create: `web/src/themes/shared/conditions.ts`
- Create: `web/test/conditions.test.ts`
- Modify: `web/src/net/demo.ts`
- Modify: `web/test/demo.test.ts` (if it exists; otherwise add the cases to `conditions.test.ts`)

**Produces:**

- `weatherLevel(fees: string, cost: string): number` in [0, 1], computed as `log10(1 + 20·fees/cost) / log10(101)`; 0 when cost ≤ 0 or unparsable.
- `class WeatherEase`
  - `set(target)`: the first call snaps, later calls retarget.
  - `update(dt)`: eases with τ = 20 s.
  - `get level()`
- `readWeatherOverride(search): number | null` (0..1) and `readHourOverride(search): number | null` (0 ≤ h < 24).
- `localHour(date: Date): number`, a fractional hour.
- `moonPhase(date: Date): number` in [0, 1): 0 is new, 0.5 is full.
- `RAIN_START = 0.5`, `RAIN_FULL = 0.9`, and `rainAmount(w)` (a smoothstep between them).

**Steps:**

- [ ] **1. Tests:**
  - `weatherLevel("0","1e11") = 0`
  - `weatherLevel("2000000000","102451410059") < 0.1`, the live mainnet sample
  - `weatherLevel(String(5e11),"1e11") ≈ 1` (rate 5)
  - rate 0.5 → within 0.05 of 0.5
  - cost `"0"` / `"x"` → 0
  - fees > cost → ≤ 1
  - Ease: snap on the first set; after 20 s, 63% of the way to a new target
  - Overrides: `"?weather=0.7"` → 0.7; `"?weather=2"` / `"abc"` → null; `"?hour=21.5"` → 21.5; `"?hour=24"` → null
  - `moonPhase(new Date("2000-01-06T18:14Z")) ≈ 0`
  - `moonPhase(new Date("2026-01-03T10:03Z")) ≈ 0.5` (full moon) within 0.02
  - `rainAmount(0.5) = 0`, `rainAmount(0.9) = 1`
- [ ] **2.** Run `npx vitest run web/test/conditions.test.ts`. Expected: FAIL (module missing).
- [ ] **3.** Implement.
  - `demo.ts`: `const random = mulberry32(Math.floor(Math.random() * 2 ** 32))` at the top, and every `Math.random()` in the file becomes `random()`.
  - The ambient's `mempoolFees = String(Math.floor(cost * 4 * (mempool / 400) ** 2))`, where cost is the existing `mempool * 5e9`.
- [ ] **4.** Run `npm test`. Expected: PASS.
- [ ] **5.** Commit `feat(web): fee-pressure weather signal, real moon phase, demo PRNG`.

### Task 2: Shared rain

**Files:**

- Create: `web/src/themes/shared/rain.ts`
- Create: `web/test/rain.test.ts`

**Consumes:** `mulberry32`.

**Produces:**

- `class Rain`
  - `constructor(opts: { cap: number; color: number; width: number; length: number; speed: number; radius: number; height: number; opacity: number; seed: number })`
  - `readonly mesh: THREE.Mesh`
  - `setIntensity(0..1)`
  - `setSimple(on)`
  - `update(t, camera)`
  - `setReducedMotion(on)`
- `rainCount(intensity, cap, simple): number`: `round(cap · intensity · (simple ? 0.5 : 1))`, clamped.

**Steps:**

- [ ] **1. Tests:**
  - `rainCount(0,1000,false)=0`, `(1,1000,false)=1000`, `(1,1000,true)=500`, `(NaN,…)=0`
  - A `Rain` built in node has `mesh.visible === false`, and after `setIntensity(0.5)` it is visible with `geometry.instanceCount === cap/2`
  - Reduced motion → not visible
- [ ] **2.** Run the test. Expected: FAIL.
- [ ] **3.** Implement:
  - An `InstancedBufferGeometry` from a unit plane, with a per-instance `aSeed` vec3 drawn from mulberry32 at construction.
  - The vertex shader places each drop at `cameraXZ + wrap(seed.xz·2r − r)`, `y = camY + height/2 − mod(uTime·speed + seed.y·height, height)`, and billboards it around Y.
  - The fragment fades by distance and toward the ends.
  - `transparent`, `depthWrite: false`, `frustumCulled: false`.
- [ ] **4.** Run the test. Expected: PASS.
- [ ] **5.** Commit `feat(web): shared instanced rain`.

### Task 3: Farm weather

**Files:**

- Modify: `web/src/themes/farm/sky.ts`
- Modify: `web/src/themes/farm/index.ts`
- Test: `web/test/farm-sky.test.ts` (create if absent)

**Produces:**

- `FarmSky.setWeather(w)`
- Pure `farmCover(signalLost: boolean, w: number) = max(lost ? 1 : 0, 0.85·w)`
- `farmSunDim(w) = 1 − 0.4·w`

**Steps:**

- [ ] **1. Tests:** `farmCover(false,0)=0`, `farmCover(true,0.2)=1`, `farmCover(false,1)=0.85`, `farmSunDim(0)=1`, `farmSunDim(1)=0.6`.
- [ ] **2.** Run the test. Expected: FAIL.
- [ ] **3.** Implement:
  - The cover target uses `farmCover`, and the sun level target is multiplied by `farmSunDim`.
  - In `index.ts`:
    - A `WeatherEase` is fed from ambient `weatherLevel(fees, cost)`, unless the override is set (then fixed).
    - Each frame calls `sky.setWeather(ease.level)` and `rain.setIntensity(rainAmount(level))`.
    - A `Rain` (light grey, thin) is built at start, and `loop.onQualityChange` drives `setSimple`.
  - Legend: add `["sw-rain", "clouds & rain — fee pressure"]`. Add a `.sw-rain` swatch to `style.css`.
- [ ] **4.** Run `npm test`. Expected: PASS. Then check `?demo=1&theme=farm&weather=1` in `npm run dev:web` by eye.
- [ ] **5.** Commit `feat(farm): fee-pressure clouds and rain`.

### Task 4: Farm daylight by local clock

**Files:**

- Modify: `web/src/themes/farm/sky.ts`
- Modify: `web/src/themes/farm/index.ts`
- Test: `web/test/farm-sky.test.ts`

**Produces:**

- `daylightAt(hour): FarmLight`, with `FarmLight = { zenith, horizon, haze, sun: THREE.Color; key, fill, night: number }`, blended from keyframes at hours 0, 5, 6.5, 9, 16, 18.5, 20, 24 (24 = 0).
- `FarmSky.setHour(h)`

**Steps:**

- [ ] **1. Tests:**
  - At 12, every colour equals `FARM`'s palette and `key = night = 0`; the multiplier and `fill` are 1.
  - At 0, `night = 1` and `key ≥ 0.3`.
  - At 23.99 vs 0.01, each component differs by < 0.02.
  - At 18.5, the sun is warmer (r/b higher) than at 12.
- [ ] **2.** Run the test. Expected: FAIL.
- [ ] **3.** Implement:
  - The dome gets `uNight` (stars: a hashed grid, as in mine's dome), and the sun disc colour comes from `FarmLight.sun`.
  - Fog and background colour follow `horizon`.
  - `index.ts` samples `localHour(new Date())` every 60 s, or uses `?hour=`.
  - Legend: `["sw-sun", "daylight — your local time"]`.
- [ ] **4.** Run `npm test`. Expected: PASS. Check `?hour=21`, `?hour=6` and `?hour=18.5` by eye.
- [ ] **5.** Commit `feat(farm): daylight follows the visitor's clock`.

### Task 5: Mine weather

**Files:**

- Modify: `web/src/themes/mine/sky.ts`
- Modify: `web/src/themes/mine/mine.ts`
- Modify: `web/src/themes/mine/index.ts`
- Test: `web/test/mine-sky.test.ts` (or the existing mine sky test)

**Produces:** `MineSky.setWeather(w)` and pure `mineStorm(w) = { day: 1 − 0.35·w, grey: 0.6·w }`.

**Steps:**

- [ ] **1. Tests:** `mineStorm(0)` → day 1, grey 0; `mineStorm(1)` → 0.65 and 0.6.
- [ ] **2.** Run the test. Expected: FAIL.
- [ ] **3.** Implement:
  - `update` multiplies `day` by `mineStorm.day`, and lerps zenith, fog and `cloudColor` toward `STORM_GREY` by `grey`.
  - The ambient handler passes `(size, cost, fees)`.
  - Rain: blue, wider, shorter.
  - Legend: `["sw-rain", "rain — fee pressure"]`.
- [ ] **4.** Run `npm test`. Expected: PASS. Check by eye with `?weather=1`.
- [ ] **5.** Commit `feat(mine): fee-pressure storm and pixel rain`.

### Task 6: Grove mist and the real moon

**Files:**

- Modify: `web/src/themes/grove/sky.ts`
- Modify: `web/src/themes/grove/trees.ts`
- Modify: `web/src/themes/grove/grove.ts`
- Modify: `web/src/themes/grove/index.ts`
- Test: `web/test/grove-sky.test.ts` (create if absent)

**Produces:**

- `Sky.setMoonPhase(p)` and `Sky.setWeather(w)`; the mist's `setWeather(w)`.
- Pure `illumination(p) = (1 − cos 2πp)/2`.
- Pure `groveFog(w) = 0.016·(1 + 0.6·w)`.

**Steps:**

- [ ] **1. Tests:** `illumination(0)=0`, `illumination(0.5)=1`, `illumination(0.25)≈0.5`, `groveFog(0)=0.016`, `groveFog(1)≈0.0256`.
- [ ] **2.** Run the test. Expected: FAIL.
- [ ] **3.** Implement:
  - The moon fragment gets `uPhase`: normal `n = (q, mu)`, light `L = (sin 2πp, 0, −cos 2πp)`, lit = `smoothstep(−0.04, 0.04, dot(n,L))`, plus earthshine 0.06.
  - The halo is multiplied by `0.25 + 0.75·illumination`.
  - `uVeil` multiplies the disc and halo by `1 − 0.4·w`.
  - The mist gets a `uWeather` that raises alpha by up to 2.2× and the bank top by up to 1.4×.
  - Grove's update applies `groveFog(level)` to `scene.fog.density`.
  - `moonLight` and `uBright` are unchanged.
  - Legend: `["sw-moon", "moon phase — tonight's real moon"]` and `["sw-mist", "mist — fee pressure"]`.
- [ ] **4.** Run `npm test`. Expected: PASS. Check `?weather=1` by eye.
- [ ] **5.** Commit `feat(grove): fee-pressure mist and the real moon phase`.

### Task 7: E2E coverage + docs

**Files:**

- Modify: `web/e2e/harness.ts` (`timezoneId: "UTC"`)
- Create: `web/e2e/conditions.spec.ts`
- Modify: `web/e2e/render-budgets.json` (via CI)
- Modify: `web/CLAUDE.md`

**Steps:**

- [ ] **1.** `conditions.spec.ts` covers four desktop cases, `farm-storm` (`weather=1`), `farm-night` (`hour=22`), `mine-storm` and `grove-storm`:
  - Settle, then check budgets under keys like `"farm-storm"` (reuse `checkBudget` by exporting it from a small `budgets.ts` shared with `scenes.spec.ts`).
  - Compare a screenshot on Linux only.
  - Also assert no console errors.
- [ ] **2.** Run `npx playwright test`. Expected: PASS locally. A missing budget key is a soft annotation locally, as in `scenes.spec.ts`.
- [ ] **3. Docs:** a "Conditions" section in `web/CLAUDE.md`.
- [ ] **4.** Commit `test(e2e): storm and night scenes; docs`.
