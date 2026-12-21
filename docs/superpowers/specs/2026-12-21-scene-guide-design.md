# Scene guide: replacing the legend panel

## Why

The legend panel explains the scene, holds the controls and carries the credits, all at once. On farm it is 11 lines plus 7 more rows, over the scene. People may not notice that it minimizes.

The goal is a scene that explains itself, with controls small enough to leave alone, and other scenes that are easy to find and try.

**Not goals:** changing what the scenes draw (apart from reorg effects), or redesigning the detail card or the block log.

**It fails if** the tags clutter the scene the way the panel did, or a visitor never learns there are six scenes.

## Approaches

| Approach                                      | Trade-off                                          |
| --------------------------------------------- | -------------------------------------------------- |
| **1. Tags on the things themselves (chosen)** | Most work: each scene reports where its things are |
| 2. One caption at a time, as things happen    | Calm, but nothing can be looked up on demand       |
| 3. The same panel, shorter                    | Cheap, but still a panel beside the scene          |

## The bar

Top left, where the panel is now, on every scene and screen size:

    ‹  farm ▾  ›    ♪  ?  ⋯

- **Scene control.** It always stays at full strength; the other buttons are dimmer until hovered or focused.
  - `‹` and `›` go to the previous and next scene, wrapping round.
  - The name opens the scene picker: all six scenes, each with a small picture and one line on what it is. The current one is marked.
  - Keys `1`–`6` still work.
- **`♪`** toggles sound (also `M`), and shows on, off or "tap to start".
- **`?`** shows and hides the guide (also `?` and `L`).
- **`⋯`** opens a menu: share this scene, replay the last hour, tip jar, credits (CoinGecko, and National Park Service where its sounds play).

Only one of picker, menu and guide is open at a time. Esc or a click outside closes it. Buttons are at least 40 px on touch screens, with accessible names.

## The guide

A tag is a short HTML label with a thin line to the thing it names, following it as the camera moves. Text is the thing, then its meaning: "chickens: mempool".

- **Asked for (`?`).** Every tag that fits is shown until dismissed.
  - Tags never overlap each other or the bar. When there isn't room, the less important ones move to a strip along the bottom.
  - The strip also lists what isn't in view now, such as rain in clear weather: "also: rain, fee pressure".
- **First visit to a scene.** Once the backlog has loaded, the main tags appear two or three at a time over about 15 seconds.
  - Any click, key or drag ends it. It plays once per scene per browser.
  - It is skipped during a replay or when arriving on a link to a block.
  - After a visitor's very first one, the scene control pulses once with "5 more scenes".
- **Reduced motion:** tags appear without fading, and the scene control does not pulse.
- **Hover or tap card:** opens with the object's name, such as "wheat: XCH spend".

### Farm's tags, most important first

| Tag                           | Points at                                       |
| ----------------------------- | ----------------------------------------------- |
| wheat: XCH spend              | a stalk in the newest rows                      |
| tractor: new block            | the tractor                                     |
| chickens: mempool             | the flock                                       |
| gourd: CAT transfer           | the newest gourd                                |
| sunflower: NFT                | the newest sunflower                            |
| scarecrow: DID activity       | the newest scarecrow                            |
| bale: a harvested block       | the newest bale                                 |
| daylight: your local time     | the sun (strip only at night)                   |
| clouds and rain: fee pressure | the sky, when there is weather; otherwise strip |
| coral crop: settled an offer  | a traded crop if one stands; otherwise strip    |

Finer points, such as "taller = larger", are left to the detail card, which already gives the amount.

## Reorg effects

Removed: farm's crows and wilt, mine's creeper, grove's ember ripple, timelord's burning thread and flares, the reorg sound, and every reorg legend line.

**Kept:** the code that takes invalidated blocks out of each scene. Without it, replaced blocks would stay on screen beside their replacements. They now simply disappear. The log's one-line "reorg" entry stays as the only trace.

## Order of work

1. Remove the reorg effects.
2. The bar, picker and menu on all six scenes. Until a scene has tags, `?` opens its current legend lines as a plain list.
3. The guide, on farm only. Stop there for the user's review.
4. Tags for grove, mine, gallery, timelord and board, then remove the plain list.

## Left to the builder

- Tag placement and the overlap rule, as pure tested code.
- Each theme reports its tags and their world positions through one optional method on its handle.
- The screenshot tests mark the first-visit tour as already seen; the guide gets tests of its own.
- Picker pictures are small static images of each scene, loaded only when the picker opens.
