/** Plain words first for wallet/network errors shown to the user. */
export function plainErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  if (lower.includes("user rejected") || lower.includes("user denied") || lower.includes("rejected the request")) {
    return "Cancelled — nothing was signed.";
  }
  if (lower.includes("insufficient funds")) {
    return "Not enough funds — add funds and try again.";
  }
  const first = raw.split("\n").find((l) => l.trim().length > 0) ?? raw;
  return first.length > 120 ? `${first.slice(0, 120)}…` : first;
}
