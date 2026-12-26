# Conditions: weather and day/night (Phase 2, step 2)

The user said "just dive in, use your judgment". Every choice below is a call I made, not something they agreed to.

## Intent

The outdoor scenes should feel like places with conditions. Weather reflects how contested the mempool is. Farm's light follows the visitor's own clock, and grove's moon shows the real lunar phase. The point is atmosphere and a slow, honest signal, not a new headline metric.

## Goals, non-goals and anti-goals

**Goals**

- **Weather in grove, farm and mine,** from fee pressure:
  - farm gets cloud, a dimmer sun and rain
  - mine gets a grey sky and pixel rain
  - grove gets thicker mist and fog, and a veiled moon
- **Real-clock light in farm:** dawn, day, dusk and a moonlit night.
- **Real moon phase in grove.**
- **URL overrides** `?weather=0..1` and `?hour=0..24`, for testing, demos and device checks.

**Non-goals**

- Gallery, board and timelord get no conditions. Gallery is indoors; board and timelord are abstract.
- Mine keeps its own 150 s day/night cycle, which is part of that theme.
- No protocol change.

**Anti-goals**

- Weather must not replace an existing mapping. Farm's overcast still means "signal lost", grove's moon brightness still means netspace, and the mempool keeps its fireflies, hens and torches.
- Real time must not change a scene's composition. Farm's sun stays where it is.
- Real time must not make a scene unreadable. Farm's night has a floor.

## The weather signal

Mainnet on 2026-12-19 showed the mempool about 93% full (102–109B of 110B cost) with 62–65 items, total fees of 0.002 XCH, and a minimum fee of 0. That held steady over a minute.

The mempool sits near full with zero-fee spends, so filling it is not congestion. Fee pressure is:

- `rate = mempoolFees / mempoolCost` (mojo per cost)
- `weatherLevel = clamp(log10(1 + 20·rate) / log10(101), 0, 1)`

| Fee rate                                            | Level  | Weather |
| --------------------------------------------------- | ------ | ------- |
| 0.02 (mainnet today)                                | ≈ 0.07 | clear   |
| 0.5                                                 | ≈ 0.5  | cloud   |
| 5 (the usual priority fee when the mempool is full) | 1      | storm   |

Rain starts at level 0.5 and is full at 0.9.

**Snap, then ease.** The first reading is applied at once, so a page that opens mid-storm shows the storm and screenshots are deterministic. After that the level eases with a time constant of about 20 s, so an ambient reading every few seconds can't flicker.

**Demo.** Demo mode's fees become `cost × 4·(mempool/400)²`. The demo's mempool walk then moves through clear, cloud and rain, where its old fixed fee rate was always clear. No theme reads `mempoolFees` today, so nothing else changes.

## Per theme

**Farm**

- `uCloudCover = max(signal lost ? 1 : 0, 0.85·w)`. The cloud shadows on the ground follow automatically.
- The sun dims by up to 40% with weather, on top of the existing signal-lost dim.
- Rain is light grey streaks.

**Mine**

- Daylight drops by up to 35% with weather, on top of the signal-lost halving.
- The sky, fog and cloud colours ease toward storm grey.
- Rain is wider, shorter and blue, in pixel style.

**Grove**

- Mist alpha and bank height grow with weather, fog density grows up to 1.6×, and the disc and halo are veiled by up to 40%.
- The moon light and the netspace brightness are unchanged.
- No rain.

**Farm's daylight**

- `daylightAt(hour)` blends keyframes for night, dawn, day and dusk across the dome colours, fog, sun colour and the key and fill intensities.
- Midday is exactly today's look.
- At night the disc becomes a pale moon and the dome shows stars, but the key light keeps a readable floor.
- The clock is sampled once a minute.

**Grove's moon phase**

- The phase comes from the date (synodic period 29.530588853 days, new moon on 2000-01-06 18:14 UTC).
- The disc gets a lit hemisphere, plus faint earthshine on the dark side.

## Rain (`themes/shared/rain.ts`)

- **Geometry:** one instanced quad per drop in a box that follows the camera, falling in the vertex shader. The CPU does no per-frame work.
- **Built up front:** it is created at scene construction and hidden while it isn't raining. Each drop's offsets come from a seeded mulberry32.
- **Density:** `setIntensity` sets the instance count.
- **Quality:** the quality governor's `simpleGeometry` step halves the count.
- **Reduced motion:** no rain. Cloud and dimming carry the weather instead.

## Determinism

- **Demo randomness:** the demo gets its own PRNG, seeded once from `Math.random` when its module loads, before any scene builds. New three.js objects then stop shifting the demo data.
- **Clock and time zone:** the e2e harness pins `timezoneId: "UTC"`. The test epoch, 2026-01-01 12:00 UTC, renders farm at midday (unchanged) and grove two days before full moon.
- **Coverage:** e2e tests night and storm through the URL overrides.

## Left to the builder

The keyframe colours, the rain box size, drop counts and colours, and the exact mist and fog gains.

## As built

- **Storm look:** cloud plus dimming alone read as a bright drizzle, so a storm (`stormAmount`) also brings a slate dome, a veiled sun disc and greyer, denser fog.
- **No second ease:** farm applies the already-eased weather directly, without easing it again, so a page opened mid-storm shows the storm at once.
- **Rain box:** it stands on the ground (`floor`) rather than around the camera's height, so drops reach the field from a raised phone camera.
- **Rain time:** it wraps every fall period, so a page left open for a day keeps float precision.
