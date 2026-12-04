import { formatChange, formatUsd, onPrice, trendOf } from "../../ui/price.js";

/**
 * A small time-travel readout pinned to the top of the screen (bottom on
 * phones): LIVE while riding the head, or how far back the view is with a
 * button to return. A second pill beside it carries the XCH/USD quote, which
 * — unlike everything else here — always reads the present.
 */
export class Hud {
  private readonly root: HTMLDivElement;
  private readonly label: HTMLSpanElement;
  private readonly price: HTMLSpanElement;
  private readonly back: HTMLButtonElement;
  private readonly hint: HTMLSpanElement;
  private lastKey = "";

  constructor(onLive: () => void) {
    this.root = document.createElement("div");
    this.root.id = "timelord-hud";
    const pills = document.createElement("div");
    pills.className = "pills";
    this.label = document.createElement("span");
    this.label.className = "pill";
    this.price = document.createElement("span");
    this.price.className = "pill price";
    this.price.hidden = true;
    this.price.title = "XCH/USD spot · 24 h change";
    pills.append(this.label, this.price);
    this.back = document.createElement("button");
    this.back.type = "button";
    this.back.textContent = "return to live ⤒";
    this.back.addEventListener("click", onLive);
    this.hint = document.createElement("span");
    this.hint.className = "hint";
    this.hint.textContent = "scroll or drag ↕ to travel through time";
    this.root.append(pills, this.back, this.hint);
    document.body.appendChild(this.root);
    onPrice(({ usd, change24h }) => {
      this.price.hidden = false;
      this.price.textContent = `XCH ${formatUsd(usd)} ${formatChange(change24h)}`;
      const trend = trendOf(change24h);
      this.price.classList.toggle("up", trend === "up");
      this.price.classList.toggle("down", trend === "down");
    });
  }

  /** Called every frame; touches the DOM only when the readout actually changes. */
  update(live: boolean, height: number | null, behind: number, traveled: boolean): void {
    const key = `${live}|${height}|${behind}|${traveled}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.label.textContent = live
      ? `● LIVE${height !== null ? ` · block ${height.toLocaleString()}` : ""}`
      : `◀ HISTORY · block ${height?.toLocaleString() ?? "—"} · ${behind} behind`;
    this.root.classList.toggle("history", !live);
    this.back.hidden = live;
    // the hint retires once someone has actually travelled
    this.hint.hidden = traveled || !live;
  }
}
