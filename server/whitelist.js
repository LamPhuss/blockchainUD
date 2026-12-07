// Whitelists: parse what the creator pastes or uploads, then build the Merkle tree the contracts check.
// Leaves follow OpenZeppelin StandardMerkleTree with types ['address', 'uint256'], the same encoding as
// SealRaise (address, capWei) and SealCollection (address, allowance).
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { getAddress, isAddress, parseEther } from 'viem';

export const MAX_ENTRIES = 20_000;
export const MAX_ALLOWANCE = 10_000;
const LEAF_TYPES = ['address', 'uint256'];
const BNB_RE = /^\d{1,9}(\.\d{1,18})?$/;

/**
 * Amount column → the uint256 the contract expects, as a decimal string.
 * raise: BNB with up to 18 decimals → wei. collection: whole number of NFTs.
 */
export function parseAmount(raw, kind) {
  const s = String(raw ?? '').trim();
  if (kind === 'raise') {
    if (!BNB_RE.test(s)) return { error: 'amount must be a BNB number like 0.5' };
    const wei = parseEther(s);
    if (wei <= 0n) return { error: 'amount must be above 0' };
    return { value: wei.toString() };
  }
  if (!/^\d{1,6}$/.test(s)) return { error: 'amount must be a whole number of NFTs' };
  const n = Number(s);
  if (n < 1 || n > MAX_ALLOWANCE) return { error: `amount must be 1 to ${MAX_ALLOWANCE}` };
  return { value: String(n) };
}

/** Lines of "address,amount" (comma, semicolon, tab or spaces; a header line is skipped) → rows. */
export function rowsFromText(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line, i) => ({ line: i + 1, cells: line.trim().split(/\s*[,;\t]\s*|\s+/).filter(Boolean) }))
    .filter((r) => r.cells.length > 0 && !/^address$/i.test(r.cells[0]));
}

/**
 * input: CSV text, or an array of { address, amount }. defaultAmount fills rows without an amount.
 * Returns { entries: [{ address (checksummed), amount }], errors: [{ line, message }] }. No entries are
 * returned when there is any error, so a list is either fully valid or not saved at all.
 */
export function parseEntries(input, kind, { defaultAmount = null } = {}) {
  const rows = typeof input === 'string'
    ? rowsFromText(input)
    : (Array.isArray(input) ? input : []).map((e, i) => ({ line: i + 1, cells: [e?.address, e?.amount].filter((x) => x != null && x !== '') }));
  const errors = [];
  const seen = new Set();
  const entries = [];
  if (rows.length > MAX_ENTRIES) return { entries: [], errors: [{ line: 0, message: `at most ${MAX_ENTRIES} wallets` }] };
  for (const { line, cells } of rows) {
    const [addr, amt = defaultAmount] = cells;
    if (!isAddress(String(addr), { strict: false })) {
      errors.push({ line, message: `not a wallet address: ${String(addr).slice(0, 60)}` });
      continue;
    }
    const address = getAddress(addr);
    if (seen.has(address)) {
      errors.push({ line, message: `${address} is listed twice` });
      continue;
    }
    seen.add(address);
    if (amt == null) {
      errors.push({ line, message: 'missing amount' });
      continue;
    }
    const a = parseAmount(amt, kind);
    if (a.error) {
      errors.push({ line, message: a.error });
      continue;
    }
    entries.push({ address, amount: a.value });
  }
  return errors.length ? { entries: [], errors } : { entries, errors };
}

/**
 * The tree's root and every wallet's proof, computed once at publish so a lookup is one row read.
 * Returns { root, count, dump, proofs: [{ address (lowercase), amount, proof }] }, or null for an empty list.
 */
export function buildTree(entries) {
  if (!entries.length) return null;
  const tree = StandardMerkleTree.of(entries.map((e) => [e.address, e.amount]), LEAF_TYPES);
  const proofs = [];
  for (const [i, [address, amount]] of tree.entries()) proofs.push({ address: address.toLowerCase(), amount: String(amount), proof: tree.getProof(i) });
  return { root: tree.root, dump: tree.dump(), count: entries.length, proofs };
}

/** { amount, proof } for a wallet in a stored dump, or null when it is not listed. */
export function proofFor(dump, wallet) {
  if (!dump || !isAddress(String(wallet), { strict: false })) return null;
  const tree = StandardMerkleTree.load(dump);
  const want = String(wallet).toLowerCase();
  for (const [i, [address, amount]] of tree.entries()) {
    if (address.toLowerCase() === want) return { amount: String(amount), proof: tree.getProof(i) };
  }
  return null;
}
