import type { VetKey } from "@icp-sdk/vetkeys";
import type { HavenEntity } from "../../kernel/protocol";
import { decryptEntityText, decryptFileFee, isFeeEnvelope, unwrapAesKeyFromGateJson } from "../../kernel/aol";

/**
 * A HavenTrade 99 "mint file": the JSON a token-gated Arkiv entity (or a dropped
 * FEE-encrypted `.fee` file) decrypts to. Everything the Bankr launch needs and
 * nothing it doesn't — the pad's defaults fill whatever is left blank.
 */
export interface MintManifest {
  name: string;
  symbol: string;
  /** Token metadata JSON URI (ipfs://… preferred). */
  metadataUri?: string;
  /** Named major ("WETH", "USDC", …) or a 0x ERC-20 address. Default: pad default (WETH on Base). */
  quote?: string;
  /** Decimal launchpad id. Default: the remembered pad, else Bankr pad 0 (signed — SDK cannot launch). */
  launchpadId?: string;
  /** Start FDV of the whole supply, human units of the quote (required for unlisted quotes). */
  startFdv?: string;
  /** Native/quote dev-buy amount, human units. */
  devBuy?: string;
  /** Built-in curve name (e.g. "runner_v1" default, "degen") or left blank for the pad default. */
  curve?: string;
  /** Flat creator fee schedule in percent, e.g. "1" = 1%. Blank = pad default. */
  feeBuyPercent?: string;
  feeSellPercent?: string;
  /** Total supply in whole tokens (18-dec base units assumed by the SDK). */
  supply?: string;
  description?: string;
  image?: string;
}

const SYMBOL_RE = /^[A-Za-z0-9$_-]{1,20}$/;

export function parseMintManifest(text: string): MintManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("Mint file is not valid JSON after decryption.");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Mint file must be a JSON object.");
  }
  const m = raw as Record<string, unknown>;
  const str = (k: string): string | undefined => {
    const v = m[k];
    return typeof v === "string" && v.trim() ? v.trim() : undefined;
  };
  const name = str("name") ?? "";
  const symbol = (str("symbol") ?? "").toUpperCase();
  if (!name || name.length > 100) throw new Error("Mint file needs a token name (1–100 chars).");
  if (!SYMBOL_RE.test(symbol)) throw new Error("Mint file needs a symbol (1–20 chars: A–Z 0–9 $ _ -).");
  return {
    name,
    symbol,
    metadataUri: str("metadataUri") ?? str("metadata_uri"),
    quote: str("quote"),
    launchpadId: str("launchpadId") ?? str("launchpad_id"),
    startFdv: str("startFdv") ?? str("start_fdv"),
    devBuy: str("devBuy") ?? str("dev_buy"),
    curve: str("curve"),
    feeBuyPercent: str("feeBuyPercent") ?? str("fee_buy_percent"),
    feeSellPercent: str("feeSellPercent") ?? str("fee_sell_percent"),
    supply: str("supply"),
    description: str("description"),
    image: str("image"),
  };
}

/** Decrypts an Arkiv entity's sealed manifest text with an unlocked VetKD epoch key. */
export async function decryptEntityManifest(entity: HavenEntity, vetKey: VetKey): Promise<MintManifest> {
  const text = await decryptEntityText(entity, vetKey);
  return parseMintManifest(text.trim().replace(/\0+$/, ""));
}

/**
 * Decrypts a dropped FEE (FRC-0120) token file. The AES key is unwrapped from a
 * donor entity's `gateJson` with the same unlocked VetKD key — i.e. whoever could
 * read the donor entity can read the mint file dropped next to it.
 */
export async function decryptTokenFile(
  bytes: Uint8Array,
  gateJson: string,
  vetKey: VetKey,
): Promise<MintManifest> {
  if (!isFeeEnvelope(bytes)) {
    // Plain JSON drop: no gate needed at all.
    return parseMintManifest(new TextDecoder().decode(bytes));
  }
  const aesKey = unwrapAesKeyFromGateJson(gateJson, vetKey);
  const plain = await decryptFileFee(bytes, aesKey);
  return parseMintManifest(new TextDecoder().decode(plain).trim().replace(/\0+$/, ""));
}
