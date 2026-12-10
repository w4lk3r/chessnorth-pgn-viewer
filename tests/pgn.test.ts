import assert from 'node:assert/strict';
import test from 'node:test';
import {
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
