import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, keccak256, concat } from 'viem';
import { parseEntries, parseAmount, buildTree, proofFor, rowsFromText, MAX_ENTRIES } from '../server/whitelist.js';

const A = '0x1111111111111111111111111111111111111111';
const B = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd';

test('amounts: BNB to wei for raises, whole numbers for collections', () => {
  assert.equal(parseAmount('0.5', 'raise').value, '500000000000000000');
  assert.equal(parseAmount('1', 'raise').value, '1000000000000000000');
  assert.ok(parseAmount('0', 'raise').error);
  assert.ok(parseAmount('-1', 'raise').error);
  assert.ok(parseAmount('1e18', 'raise').error);
  assert.ok(parseAmount('0.0000000000000000001', 'raise').error, 'more than 18 decimals');
  assert.equal(parseAmount('3', 'collection').value, '3');
  assert.ok(parseAmount('1.5', 'collection').error);
  assert.ok(parseAmount('0', 'collection').error);
  assert.ok(parseAmount('10001', 'collection').error);
});

test('CSV: separators, header, blank lines; addresses come back checksummed', () => {
  assert.deepEqual(rowsFromText('address,amount\n\n0xA;1\n 0xB\t2 \n0xC 3').map((r) => r.cells), [['0xA', '1'], ['0xB', '2'], ['0xC', '3']]);
  const { entries, errors } = parseEntries(`address,amount\n${A},0.5\n${B.toLowerCase()}, 1`, 'raise');
  assert.deepEqual(errors, []);
  assert.equal(entries[1].address, '0xABcdEFABcdEFabcdEfAbCdefabcdeFABcDEFabCD');
  assert.equal(entries[0].amount, '500000000000000000');
});

test('errors name the line; any error saves nothing', () => {
  const r = parseEntries(`${A},1\nnot-an-address,1\n${A},2\n${B}`, 'collection');
  assert.equal(r.entries.length, 0);
  assert.deepEqual(r.errors.map((e) => e.line), [2, 3, 4]);
  assert.match(r.errors[1].message, /twice/);
  assert.match(r.errors[2].message, /missing amount/);
  const d = parseEntries(`${A}\n${B}`, 'collection', { defaultAmount: '2' });
  assert.deepEqual(d.entries.map((e) => e.amount), ['2', '2']);
});

test('array input and the size limit', () => {
  const r = parseEntries([{ address: A, amount: '0.1' }], 'raise');
  assert.equal(r.entries.length, 1);
  const big = Array.from({ length: MAX_ENTRIES + 1 }, () => ({ address: A, amount: '1' }));
  assert.match(parseEntries(big, 'collection').errors[0].message, /at most/);
});

test('tree: leaf encoding matches the contracts; proofs for listed wallets only', () => {
  const { entries } = parseEntries(`${A},0.5\n${B},1`, 'raise');
  const t = buildTree(entries);
  assert.equal(t.count, 2);
  assert.match(t.root, /^0x[0-9a-f]{64}$/);
  // keccak256(bytes.concat(keccak256(abi.encode(address, uint256)))) as in SealRaise / SealCollection
  const leaf = keccak256(concat([keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [A, 500000000000000000n]))]));
  const p = proofFor(t.dump, A.toUpperCase().replace('0X', '0x'));
  assert.equal(p.amount, '500000000000000000');
  assert.ok(Array.isArray(p.proof));
  let h = leaf;
  for (const sib of p.proof) h = BigInt(h) < BigInt(sib) ? keccak256(concat([h, sib])) : keccak256(concat([sib, h]));
  assert.equal(h, t.root, 'the proof verifies against the root the same way MerkleProof.verify does');
  assert.equal(proofFor(t.dump, '0x2222222222222222222222222222222222222222'), null);
  assert.equal(proofFor(t.dump, 'junk'), null);
  assert.equal(buildTree([]), null);
});
