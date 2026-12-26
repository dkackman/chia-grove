import type { SproutEvent } from "@grove/shared";
import type { CardMeta, CardNames } from "../themes/types.js";
import { blockHeight, mojosToXch, mojosToCAT, shortHex } from "./format.js";
import { currentPrice, formatUsd, formatUsdEstimate, mojosToUsd } from "./price.js";
import { resolveMedia, nftMediaEl, sensitiveMediaEl } from "./media.js";
import { blockLink, spacescanLink, mintgardenLink } from "./links.js";

const KIND_LABELS: Record<SproutEvent["kind"], string> = {
  xch: "XCH spend",
  cat: "CAT transfer",
  nft: "NFT",
  did: "DID",
};

function el(tag: string, cls?: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

let onBlockLink: ((height: number) => void) | null = null;

/** Show a "link to block N" line on spend cards; `fn` runs when it's clicked. */
export function setBlockLinkHandler(fn: (height: number) => void): void {
  onBlockLink = fn;
}

let cardNames: CardNames = {};

/** What spends look like in the running scene, so a card can say which thing it is about. */
export function setCardNames(names: CardNames): void {
  cardNames = names;
}

/** "wheat: XCH spend", or just "XCH spend" in a scene that names nothing. Pure. */
export function cardHeading(event: CardMeta, names: CardNames): string {
  const what = event.kind === "nft" && event.mint ? "NFT mint" : KIND_LABELS[event.kind];
  const name = names[event.kind];
  return name ? `${name}: ${what}` : what;
}

/** The card's trade line: only a single spend that settled an offer, never a block-wide aggregate. */
export function tradeLine(event: CardMeta): string | null {
  return event.trade && !event.aggregate ? "settled an offer" : null;
}

export function showCard(event: CardMeta): void {
  const card = document.getElementById("card") as HTMLDivElement;
  card.replaceChildren();

  // When the row folds several spends into one (board XCH/CAT aggregates), the
  // amount above is a block-wide total — so the card must not pin it to a single
  // coin's id or a per-coin explorer link, which would describe a different
  // value. A count of 1 is effectively a single spend; show it normally.
  const agg = event.aggregate && event.aggregate.count > 1 ? event.aggregate : null;

  const h3 = document.createElement("h3");
  if (event.catName) {
    // the coin's own name is the title, so what it is goes above it
    if (cardNames[event.kind]) card.appendChild(el("div", "dim", cardHeading(event, cardNames)));
    h3.appendChild(document.createTextNode(event.catName));
    if (event.catTicker) {
      h3.appendChild(el("span", "ticker", event.catTicker));
    }
  } else {
    h3.textContent = cardHeading(event, cardNames);
  }
  card.appendChild(h3);
  const trade = tradeLine(event);
  if (trade) card.appendChild(el("div", "trade", trade));

  if (event.catIconUrl) {
    const img = document.createElement("img");
    img.src = event.catIconUrl;
    img.alt = event.catName ?? "CAT";
    img.loading = "lazy";
    img.className = "cat-icon";
    card.appendChild(img);
  } else {
    const media = resolveMedia(event);
    if (media.render === "art") {
      card.appendChild(nftMediaEl(media.src, media.kind));
    } else if (media.render === "blur") {
      const node = sensitiveMediaEl(event, media);
      node.classList.add("sensitive");
      card.appendChild(node);
      card.appendChild(el("div", "media-note", "sensitive content"));
    } else if (media.render === "placeholder") {
      card.appendChild(el("div", "media-note", "media unavailable"));
    }
  }

  // NFT/DID singletons are 1-mojo coins: "0.000000000001 XCH" is noise, so
  // only fungible spends show an amount
  const amountLabel =
    event.kind === "cat"
      ? `${mojosToCAT(event.amount)} ${event.catTicker ?? "CAT"} · `
      : event.kind === "xch"
        ? `${mojosToXch(event.amount)} XCH · `
        : "";
  card.appendChild(el("div", undefined, `${amountLabel}block ${blockHeight(event.height)}`));
  const price = currentPrice();
  if (price && event.kind === "xch" && event.amount !== "0") {
    card.appendChild(
      el(
        "div",
        "dim",
        `${formatUsdEstimate(mojosToUsd(event.amount, price.usd))} at ${formatUsd(price.usd)}/XCH`
      )
    );
  }
  if (agg) {
    card.appendChild(el("div", "dim", `${agg.count} spends this block`));
  } else {
    card.appendChild(el("div", "dim", `coin ${shortHex(event.coinId)}`));
  }

  if (event.assetId) {
    card.appendChild(el("div", "dim", `asset ${shortHex(event.assetId)}`));
  }
  if (event.launcherId) {
    card.appendChild(el("div", "dim", `launcher ${shortHex(event.launcherId)}`));
  }

  const linkDiv = el("div");
  const a = document.createElement("a");
  const spacescan = spacescanLink(event, agg?.count);
  a.href = spacescan.href;
  a.target = "_blank";
  a.rel = "noopener";
  a.textContent = spacescan.label;
  linkDiv.appendChild(a);
  card.appendChild(linkDiv);

  const mintgarden = mintgardenLink(event.nftId);
  if (mintgarden) {
    const mgDiv = el("div");
    const mg = document.createElement("a");
    mg.href = mintgarden.href;
    mg.target = "_blank";
    mg.rel = "noopener";
    mg.textContent = mintgarden.label;
    mgDiv.appendChild(mg);
    card.appendChild(mgDiv);
  }

  if (onBlockLink) {
    const handler = onBlockLink;
    const link = blockLink(event.height, location.href);
    const blockDiv = el("div");
    const b = document.createElement("a");
    b.href = link.href;
    b.className = "block-link";
    b.textContent = link.label;
    b.addEventListener("click", (e) => {
      e.preventDefault(); // stay on the page: mark the block instead of reloading
      handler(event.height);
    });
    blockDiv.appendChild(b);
    card.appendChild(blockDiv);
  }

  card.classList.add("visible");
}

export function hideCard(): void {
  const card = document.getElementById("card") as HTMLDivElement;
  card.classList.remove("visible");
}
