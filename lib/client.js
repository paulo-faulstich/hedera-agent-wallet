import { Client, Hbar, PrivateKey } from "@hiero-ledger/sdk";
import dotenv from "dotenv";

dotenv.config();

// Always use fromStringECDSA — the generic fromString() can misdetect the key type and silently produce INVALID_SIGNATURE at execute time.
export const operatorKey = PrivateKey.fromStringECDSA(process.env.OPERATOR_KEY);

// The SDK caps fees at 2 HBAR by default. A token create with KYC, freeze and fee keys costs
// about US$1, which is more than 2 HBAR at current prices. The cap is a ceiling: only the real fee is charged.
export function buildClient() {
  return Client.forTestnet()
    .setOperator(process.env.OPERATOR_ID, operatorKey)
    .setDefaultMaxTransactionFee(new Hbar(20))
    .setDefaultMaxQueryPayment(new Hbar(2));
}

export function loadKey(envVar) {
  const value = process.env[envVar];
  if (!value) throw new Error(`Missing env var: ${envVar}`);
  return PrivateKey.fromStringECDSA(value);
}
