// xchtip.app embeddable tip widget. The script boots on load, finds its own
// <script> tag, and mounts the button inline right after it — so injecting it
// into our own container lands the button here in the menu.
//
// It's loaded only when someone asks for it: the widget pulls further
// third-party code (esm.sh, WalletConnect) that most visitors never need, so
// until that click nothing leaves this origin for it.
export const TIP_SCRIPT_SRC = "https://xchtip.app/embed/xch-tip.js";

export function buildTipJar(): HTMLDivElement {
  const tip = document.createElement("div");
  tip.id = "menu-tip";

  const open = document.createElement("button");
  open.type = "button";
  open.id = "menu-tip-open";
  open.textContent = "tip the grove (XCH)";
  open.addEventListener("click", () => {
    open.disabled = true;
    open.textContent = "loading tip jar…";

    const script = document.createElement("script");
    script.src = TIP_SCRIPT_SRC;
    script.async = true;
    script.dataset.recipient = "xch1tjmpazqs9vnylc40ygw4xtq6e760nha3l8cw8kp3jx5rrq79krxqs5pg0g";
    script.dataset.asset = "xch";
    script.dataset.scheme = "green";
    script.dataset.variant = "inline";
    script.addEventListener("load", () => open.remove());
    script.addEventListener("error", () => {
      script.remove();
      open.disabled = false;
      open.textContent = "tip jar unavailable — retry";
    });
    tip.appendChild(script);
  });
  tip.appendChild(open);

  return tip;
}
