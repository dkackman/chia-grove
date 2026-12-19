import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { THEMES } from "../src/themes/index.js";
import type { GroveStats } from "../src/themes/shared/test-hook.js";
import { openScene, settle, stats, VIEWPORTS, type ViewportName } from "./harness.js";

// One deterministic demo-mode run per theme × viewport: render counts are
// checked against render-budgets.json everywhere; the screenshot is compared
// only on Linux, where the baselines are made (by the update-baselines
// workflow — software WebGL output differs between arm64 hosts and CI's amd64).
//
// `--update-snapshots` also rewrites the budgets at 20% above what was measured.

type BudgetKey = "calls" | "triangles" | "geometries" | "textures";
type Budgets = Record<string, Partial<Record<ViewportName, Record<BudgetKey, number>>>>;

const BUDGET_KEYS: readonly BudgetKey[] = ["calls", "triangles", "geometries", "textures"];
const HEADROOM = 1.2;
const BUDGETS_FILE = fileURLToPath(new URL("./render-budgets.json", import.meta.url));

const readBudgets = (): Budgets => {
  try {
    return JSON.parse(readFileSync(BUDGETS_FILE, "utf8")) as Budgets;
  } catch {
    return {};
  }
};
const budgets = readBudgets();
const measured: Budgets = {};

const updating = (): boolean => {
  const mode = test.info().config.updateSnapshots;
  return mode === "all" || mode === "changed";
};

function checkBudget(id: string, vp: ViewportName, s: GroveStats): void {
  if (updating()) {
    measured[id] ??= {};
    measured[id][vp] = Object.fromEntries(
      BUDGET_KEYS.map((k) => [k, Math.ceil(s[k] * HEADROOM)])
    ) as Record<BudgetKey, number>;
    return;
  }
  const budget = budgets[id]?.[vp];
  expect(
    budget,
    `no render budget for ${id}/${vp} — run the update-baselines workflow (or --update-snapshots)`
  ).toBeDefined();
  for (const k of BUDGET_KEYS) {
    expect.soft(s[k], `${id}/${vp} ${k}`).toBeLessThanOrEqual(budget![k]);
  }
}

test.afterAll(() => {
  if (Object.keys(measured).length === 0) return;
  const merged: Budgets = { ...readBudgets() };
  for (const [id, byVp] of Object.entries(measured)) merged[id] = { ...merged[id], ...byVp };
  const sorted = Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(BUDGETS_FILE, JSON.stringify(sorted, null, 2) + "\n");
});

for (const theme of THEMES) {
  for (const vp of Object.keys(VIEWPORTS) as ViewportName[]) {
    test(`${theme.id} · ${vp}`, async ({ browser }) => {
      const page = await openScene(browser, theme.id, { viewport: vp });
      try {
        await settle(page);
        checkBudget(theme.id, vp, await stats(page));
        if (process.platform !== "linux") {
          // not test.skip(): a skip would hide a soft budget failure above
          test.info().annotations.push({ type: "screenshot", description: "linux/amd64 only" });
          return;
        }
        await expect(page).toHaveScreenshot(`${theme.id}-${vp}.png`);
      } finally {
        await page.context().close();
      }
    });
  }
}

// Conditions (weather from fee pressure, farm's local hour), pinned through
// their URL overrides since the demo's own weather and the fixed clock never
// reach a storm or the night. Desktop, plus farm's storm on a phone.
const CONDITIONS: Array<{ id: string; theme: string; query: string; vp?: ViewportName }> = [
  { id: "farm-storm", theme: "farm", query: "weather=1" },
  // an upright phone raises and backs the camera away: the rain must still reach the field
  { id: "farm-storm", theme: "farm", query: "weather=1", vp: "phone" },
  { id: "farm-night", theme: "farm", query: "hour=22" },
  { id: "mine-storm", theme: "mine", query: "weather=1" },
  { id: "grove-storm", theme: "grove", query: "weather=1" },
];

for (const c of CONDITIONS) {
  const vp = c.vp ?? "desktop";
  test(`${c.id} · ${vp}`, async ({ browser }) => {
    const errors: string[] = [];
    const page = await openScene(browser, c.theme, {
      viewport: vp,
      query: c.query,
      beforeLoad: (p) => {
        p.on("pageerror", (e) => errors.push(String(e)));
        p.on("console", (m) => {
          if (m.type() === "error") errors.push(m.text());
        });
      },
    });
    try {
      await settle(page);
      expect(errors).toEqual([]);
      checkBudget(c.id, vp, await stats(page));
      if (process.platform !== "linux") {
        test.info().annotations.push({ type: "screenshot", description: "linux/amd64 only" });
        return;
      }
      await expect(page).toHaveScreenshot(`${c.id}-${vp}.png`);
    } finally {
      await page.context().close();
    }
  });
}
