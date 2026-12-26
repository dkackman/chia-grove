/** Mojo string → XCH decimal string (1 XCH = 1e12 mojos). */
export function mojosToXch(mojos: string): string {
  const padded = mojos.padStart(13, "0");
  const whole = padded.slice(0, -12).replace(/^0+(?=\d)/, "");
  const frac = padded.slice(-12).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

/** A block height as the shell writes it everywhere: "7,000,000". */
export function blockHeight(height: number): string {
  return height.toLocaleString("en-US");
}

const FEE_SMALL = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 2 });
const FEE_LARGE = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

/** A fee in XCH to two figures ("0.00064"): for reading at a glance, not for accounting. */
export function roundedXch(mojos: string): string {
  const xch = Number(mojosToXch(mojos));
  return (xch < 1 ? FEE_SMALL : FEE_LARGE).format(xch);
}

/** CAT mojo string → CAT decimal string (1 CAT = 1000 mojos). */
export function mojosToCAT(mojos: string): string {
  const padded = mojos.padStart(4, "0");
  const whole = padded.slice(0, -3).replace(/^0+(?=\d)/, "");
  const frac = padded.slice(-3).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

export function shortHex(hex: string): string {
  return `${hex.slice(0, 8)}…${hex.slice(-6)}`;
}
