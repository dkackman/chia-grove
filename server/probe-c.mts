import { RpcClient, Clvm, Constants } from "chia-wallet-sdk";
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const rpc = RpcClient.mainnet();
const SETTLE = hex(Constants.settlementPaymentHash());
const peak = (await rpc.getBlockchainState()).blockchainState!.peak.height;
let shown = 0, throws = 0;
const phCount = new Map<string, number>();
for (let h = peak - 400; h <= peak && shown < 3; h++) {
  const r = (await rpc.getBlockRecordByHeight(h)).blockRecord!;
  if (r.timestamp == null) continue;
  const spends = (await rpc.getBlockSpends(r.headerHash)).blockSpends ?? [];
  if (!spends.some((s) => hex(s.coin.puzzleHash) === SETTLE)) continue;
  shown++;
  console.log(`== ${h}: ${spends.length} spends`);
  const clvm = new Clvm();
  for (const s of spends) {
    let kind = "plain";
    let p2 = "";
    try {
      const p = clvm.deserializeWithBackrefs(s.puzzleReveal).puzzle();
      const sol = clvm.deserializeWithBackrefs(s.solution);
      const n = p.parseNft(s.coin, sol);
      if (n) { kind = "nft"; p2 = hex(n.p2Puzzle.puzzleHash); }
      else { const c = p.parseCat(s.coin, sol); if (c) { kind = "cat"; p2 = hex(c.p2Puzzle.puzzleHash); } else if (p.parseDid(s.coin, sol)) kind = "did"; else { const u = p.uncurry(); kind = "plain mod=" + (u ? hex(u.program.treeHash()).slice(0, 8) : "-"); } }
    } catch (e) { throws++; kind = "THROW " + String(e).slice(0, 60); }
    const ph = hex(s.coin.puzzleHash);
    console.log(` ${kind.padEnd(24)} ph=${ph === SETTLE ? "SETTLE" : ph.slice(0, 8)} p2=${p2 === SETTLE ? "SETTLE" : p2.slice(0, 8)} amt=${s.coin.amount}`);
  }
}
console.log("throws", throws);
