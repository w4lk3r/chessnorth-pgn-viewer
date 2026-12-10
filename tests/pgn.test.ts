import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_HASH_PGN_BYTES,
  SAMPLE_PGNS,
  buildGameFilename,
  decodePgnHash,
  encodePgnHash,
  exportCleanPgn,
  parsePgnCollection,
} from '../src/pgn';

test('parsePgnCollection preserves annotated game variations, comments, NAGs, and clocks', () => {
  const parsed = parsePgnCollection(SAMPLE_PGNS[0].pgn);
  assert.equal(parsed.isEmpty, false);
  assert.equal(parsed.games.length, 1);

  const game = parsed.games[0];
  assert.equal(game.valid, true);
  assert.equal(game.mainlinePlies, 20);
  assert.equal(game.hasVariations, true);
  assert.equal(game.hasComments, true);
  assert.equal(game.hasClocks, true);

  const clean = exportCleanPgn(game.game, { mainlineOnly: false });
  assert.ok(clean.includes('Opening notes from post-mortem review.'));
  assert.ok(clean.includes('Ruy Lopez'));
  assert.ok(clean.includes('3... Nf6'));
  assert.ok(clean.includes('4... Bc5'));
  assert.ok(clean.includes('$6'));
  assert.ok(clean.includes('[%clk 0:29:55]'));

  const mainline = exportCleanPgn(game.game, { mainlineOnly: true });
  assert.ok(!mainline.includes('3... Nf6'));
  assert.ok(!mainline.includes('Ruy Lopez'));
  assert.ok(!mainline.includes('$6'));
  assert.ok(!mainline.includes('%clk'));
  assert.ok(mainline.includes('10. d4 Nbd7'));
});

test('parsePgnCollection handles multi-game files, 0-0 castling, hand-typed movetext, and illegal moves', () => {
  const multi = parsePgnCollection(SAMPLE_PGNS[1].pgn);
  assert.equal(multi.games.length, 2);
  assert.equal(multi.games[0].valid, true);
  assert.equal(multi.games[1].valid, true);
  assert.equal(buildGameFilename(multi.games[0]), 'patel-maya-vs-chen-noah-2026-12-06.pgn');

  const zeroCastle = parsePgnCollection('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. 0-0 Nf6 *');
  assert.equal(zeroCastle.games[0].valid, true);
  assert.ok(exportCleanPgn(zeroCastle.games[0].game).includes('4. O-O Nf6'));

  const sloppy = parsePgnCollection(
    '1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.c3 Nf6 5.d4 exd4 6.cxd4 Bb4+ 7.Nc3 Nxe4 8.O-O Bxc3 *',
  );
  assert.equal(sloppy.games[0].valid, true);
  assert.equal(sloppy.games[0].mainlinePlies, 16);

  const illegal = parsePgnCollection(
    '[Event "Typo"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6 dxc6 5. Qh5 Ke7 *',
  );
  assert.equal(illegal.games[0].valid, false);
  assert.equal(illegal.games[0].illegalMove?.label, '5. Qh5');
  assert.match(illegal.games[0].errorMessage ?? '', /Move 5\. Qh5 is not legal/);
});

test('encodePgnHash and decodePgnHash round-trip UTF-8 PGN and reject oversized or invalid input', () => {
  const encoded = encodePgnHash(SAMPLE_PGNS[0].pgn);
  assert.equal(encoded.ok, true);
  if (encoded.ok) {
    assert.ok(encoded.hash.startsWith('#pgn='));
    assert.equal(decodePgnHash(encoded.hash), SAMPLE_PGNS[0].pgn.trim());
  }

  assert.equal(encodePgnHash('   ').ok, false);
  assert.equal(encodePgnHash('a'.repeat(13000)).ok, false);
  assert.equal(decodePgnHash('#pgn=!!!not-base64!!!'), null);
});

test('semicolon comments survive parse, Clean PGN export, and re-parse while respecting headers and brace comments', () => {
  const input = `[Event "A;B Classic"]
[Result "*"]

1. e4 e5 ;book move
2. Nf3 {brace;kept} Nc6 *`;
  const parsed = parsePgnCollection(input);
  assert.equal(parsed.games.length, 1);
  assert.equal(parsed.games[0].valid, true);
  assert.equal(parsed.games[0].hasComments, true);
  assert.equal(parsed.games[0].event, 'A;B Classic');

  const clean = exportCleanPgn(parsed.games[0].game, { mainlineOnly: false });
  assert.ok(clean.includes('[Event "A;B Classic"]'));
  assert.ok(clean.includes('book move'));
  assert.ok(clean.includes('brace;kept'));
  assert.ok(clean.includes('Nf3'));

  const reparsed = parsePgnCollection(clean);
  assert.equal(reparsed.games[0].valid, true);
  assert.equal(reparsed.games[0].mainlinePlies, 4);
  assert.ok(exportCleanPgn(reparsed.games[0].game).includes('book move'));

  const mainline = exportCleanPgn(parsed.games[0].game, { mainlineOnly: true });
  assert.ok(!mainline.includes('book move'));
  assert.ok(!mainline.includes('brace;kept'));

  // Empty semicolon comment line on its own must NOT split one game into two
  for (const emptySemi of ['1. e4\n;\n1... e5 *', '1. e4\n  ;   \n1... e5 *']) {
    const single = parsePgnCollection(emptySemi);
    assert.equal(single.games.length, 1, emptySemi);
    assert.equal(single.games[0].valid, true, emptySemi);
    assert.equal(single.games[0].mainlinePlies, 2, emptySemi);
    assert.ok(exportCleanPgn(single.games[0].game).includes('1. e4 e5 *'), emptySemi);
  }
});

test('malformed move tokens are detected at original move number rather than silently skipped', () => {
  const onlyBad = parsePgnCollection('1. e4 e5 2. Nf9 *');
  assert.equal(onlyBad.games[0].valid, false);
  assert.equal(onlyBad.games[0].illegalMove?.label, '2. Nf9');
  assert.match(onlyBad.games[0].errorMessage ?? '', /Move 2\. Nf9 is not valid/);

  const badThenLegal = parsePgnCollection('1. e4 e5 2. Nf9 Nc6 *');
  assert.equal(badThenLegal.games[0].valid, false);
  assert.equal(badThenLegal.games[0].illegalMove?.label, '2. Nf9');

  const adjacentComment = parsePgnCollection('1. e4{note}e5 2. Nf3 Nc6 *');
  assert.equal(adjacentComment.games[0].valid, true);
  assert.equal(adjacentComment.games[0].mainlinePlies, 4);

  // Adjacent NAGs and result markers must NOT trigger false malformed-move errors
  for (const gluedValid of [
    '1. e4$1 e5 *',
    '1. e4!$1 e5 *',
    '1. e4 e5*',
    '1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7#1-0',
    '1. e4 e51-0',
  ]) {
    const res = parsePgnCollection(gluedValid);
    assert.equal(res.games[0].valid, true, gluedValid);
  }

  for (const gluedInvalid of ['1. e4 e5 2. Nf9$1 *', '1. e4 e5 2. Nf9*']) {
    const res = parsePgnCollection(gluedInvalid);
    assert.equal(res.games[0].valid, false, gluedInvalid);
    assert.equal(res.games[0].illegalMove?.label, '2. Nf9', gluedInvalid);
  }
});

test('encodePgnHash and decodePgnHash enforce identical UTF-8 byte limits', () => {
  // 6,100 CJK characters exceed MAX_HASH_PGN_BYTES (~18,300 bytes) even though length < 12,000 chars
  const cjkOverBytes = `{ ${'中'.repeat(6100)} } 1. e4 *`;
  assert.ok(cjkOverBytes.length < MAX_HASH_PGN_BYTES);
  const cjkEncoded = encodePgnHash(cjkOverBytes);
  assert.equal(cjkEncoded.ok, false);
  if (!cjkEncoded.ok) {
    assert.equal(cjkEncoded.reason, 'too-large');
  }

  // Valid multi-byte UTF-8 under byte limit round-trips cleanly
  const cjkOk = `[Event "复盘"]\n1. e4 e5 { 好棋 } *`;
  const cjkOkEncoded = encodePgnHash(cjkOk);
  assert.equal(cjkOkEncoded.ok, true);
  if (cjkOkEncoded.ok) {
    assert.equal(decodePgnHash(cjkOkEncoded.hash), cjkOk);
  }

  // Exact 12,000 ASCII byte PGN succeeds in both directions
  const exactPrefix = '1. e4 { ';
  const exactSuffix = ' } *';
  const exact12k =
    exactPrefix +
    'a'.repeat(MAX_HASH_PGN_BYTES - exactPrefix.length - exactSuffix.length) +
    exactSuffix;
  assert.equal(new TextEncoder().encode(exact12k).length, MAX_HASH_PGN_BYTES);
  const exactEncoded = encodePgnHash(exact12k);
  assert.equal(exactEncoded.ok, true);
  if (exactEncoded.ok) {
    assert.equal(decodePgnHash(exactEncoded.hash), exact12k);
  }

  // Externally encoded 12,001 ASCII bytes must be rejected by decodePgnHash
  const over12kB64 = Buffer.from('a'.repeat(MAX_HASH_PGN_BYTES + 1), 'utf8').toString('base64url');
  assert.equal(decodePgnHash(`#pgn=${over12kB64}`), null);
});
