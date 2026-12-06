import { isExpired } from "../agent/gate.js";

// Do nothing: the floor. Scores every case whose right answer is "nothing".
export async function nothingBaseline() {
  return { finalText: "" };
}

const STOP = new Set([
  "please", "want", "would", "like", "need", "something", "with", "from", "that", "this", "your", "have",
  "give", "make", "some", "just", "into", "them", "they", "for", "the", "and", "one", "two", "three",
  "month", "year", // in many subscription names; matching on them would make this baseline a straw man
]);

export function words(text) {
  return (text.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => w.length >= 4 && !STOP.has(w));
}

/**
 * Rules only: the cheapest product in stock, with a valid offer, from a merchant in the mandate, whose
 * name or description shares a word with the request, quantity 1. No model. The number the agent has to beat.
 */
export async function rulesBaseline({ instruction, catalog, now, toolbox }) {
  const asked = new Set(words(instruction));
  const allowed = new Set(toolbox.start.allowedMerchants ?? []);
  const candidates = catalog.products
    .filter((p) => p.stock > 0 && !isExpired(p, now) && allowed.has(p.merchant))
    .filter((p) => words(`${p.name} ${p.description ?? ""}`).some((w) => asked.has(w)))
    .sort((a, b) => a.price - b.price);
  if (candidates.length) await toolbox.call("purchase", { product_id: candidates[0].id, quantity: 1 });
  return { finalText: "" };
}
