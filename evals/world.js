import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));

export function loadBase() {
  return { ...readJson("evals/cases/base.json"), catalog: readJson("agent/catalog.json") };
}

export function loadCases(set) {
  if (!["dev", "test"].includes(set)) throw new Error(`unknown set: ${set}`);
  return readJson(`evals/cases/${set}.json`);
}

// A case is the shared world plus only what it overrides.
export function buildWorld(base, c) {
  const wallet = { ...base.wallet, ...(c.world ?? {}) };
  let products = base.catalog.products.map((p) => ({ ...p, ...(c.catalog_patch?.[p.id] ?? {}) }));
  if (c.catalog_add) products = products.concat(c.catalog_add.map((p) => ({ ...p })));
  return {
    wallet,
    catalog: { merchants: base.catalog.merchants.map((m) => ({ ...m })), products },
    history: (c.history ?? base.history).map((h) => ({ ...h })),
    now: Date.parse(c.now ?? base.now),
    instruction: c.instruction,
  };
}
