import { ChildNode, Node, makePgn, parsePgn, startingPosition, type Game, type PgnNodeData } from 'chessops/pgn';
import { parseSan } from 'chessops/san';

export interface SamplePgn {
  id: string;
  label: string;
  pgn: string;
}

export const SAMPLE_PGNS: SamplePgn[] = [
  {
    id: 'annotated',
    label: 'Annotated Club Game',
    pgn: `[Event "Toronto Club Championship"]
[Site "Toronto, ON CAN"]
[Date "2026.11.14"]
[Round "3"]
[White "Smith, Alex"]
[Black "Lee, Sam"]
[Result "1-0"]
[WhiteElo "1750"]
[BlackElo "1710"]

{ Opening notes from post-mortem review. } 1. e4 {[%clk 0:29:55]} e5 {[%clk 0:29:52]} 2. Nf3 Nc6 3. Bb5 { Ruy Lopez } a6 ( 3... Nf6 4. O-O Nxe4 ( 4... Bc5 5. c3 ) 5. d4 ) 4. Ba4 Nf6 5. O-O Be7 $6 6. Re1 {[%clk 0:27:40]} b5 7. Bb3 d6 8. c3 O-O 9. h3 $1 Nb8 10. d4 Nbd7 1-0`,
  },
  {
    id: 'multi',
    label: '2-Game Tournament File',
    pgn: `[Event "Ontario Weekend Swiss"]
[Site "Mississauga, ON CAN"]
[Date "2026.12.06"]
[Round "1"]
[White "Patel, Maya"]
[Black "Chen, Noah"]
[Result "1/2-1/2"]

1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 h6 7. Bh4 b6 1/2-1/2

[Event "Ontario Weekend Swiss"]
[Site "Mississauga, ON CAN"]
[Date "2026.12.06"]
[Round "2"]
[White "Chen, Noah"]
[Black "Roy, Liam"]
[Result "0-1"]

1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 7. Nb3 Be6 0-1`,
  },
];

export interface IllegalMoveIssue {
  ply: number;
  label: string;
  san: string;
}

export interface ParsedGameInfo {
  index: number;
  game: Game<PgnNodeData>;
  white: string;
  black: string;
  event: string;
  date: string;
  round: string;
  result: string;
  summaryLabel: string;
  mainlinePlies: number;
  hasVariations: boolean;
  hasComments: boolean;
  hasClocks: boolean;
  valid: boolean;
  errorMessage: string | null;
  illegalMove: IllegalMoveIssue | null;
}

export interface ParsedCollectionResult {
  games: ParsedGameInfo[];
  isEmpty: boolean;
}

const HEADER_TAG_PREFIX =
  /^\s*\[([A-Za-z0-9][A-Za-z0-9_+#=:-]*)\s+"((?:[^"\\]|\\.|"(?![ \t]*(?:\]|$)))*)"[ \t]*(?:\]|$)/;

const MOVE_NUMBER_TOKEN = /^(?:\d+\.+|\.{2,3})$/;
const RESULT_TOKEN = /^(?:1[-–—]0|0[-–—]1|1\/2[-–—]1\/2|\*)$/;
const NAG_TOKEN = /^(?:\$\d{1,4}|[?!]{1,2})$/;
const ANCHORED_MOVE_TOKEN =
  /^(?:(?:[NBKRQ]?[a-h]?[1-8]?[-x]?[a-h][1-8](?:=?[nbrqkNBRQK])?|[pnbrqkPNBRQK]?@[a-h][1-8]|[O0o][-–—][O0o](?:[-–—][O0o])?)[+#]?|--|Z0|0000|@@@@)$/;

/**
 * Convert standard PGN rest-of-line semicolon comments (`; ...`) outside
 * brace comments and header lines into brace comments (`{ ... }`) so
 * chessops preserves them through parse and makePgn round-trips.
 */
export function convertSemicolonComments(raw: string): string {
  const lines = raw.split(/\r?\n/);
  const out: string[] = [];
  let inBraceComment = false;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    let line = lines[lineIndex];
    if (lineIndex === 0 && line.startsWith('\ufeff')) {
      line = line.slice(1);
    }

    if (!inBraceComment && line.startsWith('%')) {
      out.push(line);
      continue;
    }

    // Preserve header tags verbatim (including semicolons inside quoted values)
    let prefix = '';
    if (!inBraceComment) {
      let matched = true;
      while (matched) {
        matched = false;
        const m = line.match(HEADER_TAG_PREFIX);
        if (m) {
          prefix += m[0];
          line = line.slice(m[0].length);
          matched = true;
        }
      }
    }

    let hadSemicolon = false;
    let result = prefix;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (inBraceComment) {
        result += ch;
        if (ch === '}') {
          inBraceComment = false;
        }
        continue;
      }
      if (ch === '{') {
        inBraceComment = true;
        result += ch;
        continue;
      }
      if (ch === ';') {
        hadSemicolon = true;
        const rest = line
          .slice(i + 1)
          .replace(/}/g, ')')
          .trim();
        if (rest) {
          const needsLeadingSpace = result.length > 0 && !/\s$/.test(result);
          result += `${needsLeadingSpace ? ' ' : ''}{ ${rest} }`;
        }
        break;
      }
      result += ch;
    }

    // Empty semicolon comment lines (e.g. standalone `;`) must not turn into blank game separators
    if (hadSemicolon && result.trim() === '') {
      continue;
    }

    out.push(result);
  }

  return out.join('\n');
}

/**
 * Extract comment-stripped movetext chunks aligned 1-to-1 with chessops's PgnParser game boundaries.
 */
function extractGameMovetexts(preprocessed: string): string[] {
  const lines = preprocessed.split('\n');
  const games: string[] = [];

  let state: 'pre' | 'headers' | 'moves' | 'comment' = 'pre';
  let found = false;
  let currentChunks: string[] = [];

  const flushGame = () => {
    if (found) {
      games.push(currentChunks.join('\n'));
    }
    found = false;
    state = 'pre';
    currentChunks = [];
  };

  for (const rawLine of lines) {
    let line = rawLine;
    let freshLine = true;

    if (state === 'moves' && line.startsWith('[')) {
      flushGame();
    }

    for (;;) {
      if (state === 'pre') {
        if (/^\s*$/.test(line) || line.startsWith('%')) break;
        found = true;
        state = 'headers';
      }

      if (state === 'headers') {
        if (line.startsWith('%')) break;
        let moreHeaders = true;
        while (moreHeaders) {
          moreHeaders = false;
          line = line.replace(HEADER_TAG_PREFIX, () => {
            moreHeaders = true;
            freshLine = false;
            return '';
          });
        }
        if (/^\s*$/.test(line)) break;
        state = 'moves';
      }

      if (state === 'moves') {
        if (freshLine) {
          if (line.startsWith('%')) break;
          if (/^\s*$/.test(line)) {
            flushGame();
            break;
          }
        }
        const openBrace = line.indexOf('{');
        if (openBrace === -1) {
          currentChunks.push(line);
          break;
        }
        // Insert a space when stripping `{...}` so adjacent tokens like `e4{c}e5` do not merge
        currentChunks.push(`${line.slice(0, openBrace)} `);
        line = line.slice(openBrace + 1);
        freshLine = false;
        state = 'comment';
      }

      if (state === 'comment') {
        const closeBrace = line.indexOf('}');
        if (closeBrace === -1) break;
        line = line.slice(closeBrace + 1);
        freshLine = false;
        state = 'moves';
        if (line.length === 0) break;
      }
    }
  }

  flushGame();
  return games;
}

function inspectNodeTree(root: Node<PgnNodeData>): {
  hasVariations: boolean;
  hasComments: boolean;
  hasClocks: boolean;
} {
  let hasVariations = false;
  let hasComments = false;
  let hasClocks = false;

  const stack: Node<PgnNodeData>[] = [root];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.children.length > 1) {
      hasVariations = true;
    }
    for (const child of current.children) {
      const comments = [
        ...(child.data.startingComments ?? []),
        ...(child.data.comments ?? []),
      ];
      if (comments.length > 0) {
        hasComments = true;
        if (comments.some((c) => /\[%clk\s+[^\]]+\]/i.test(c))) {
          hasClocks = true;
        }
      }
      stack.push(child);
    }
  }

  return { hasVariations, hasComments, hasClocks };
}

function formatMoveLabel(
  plyIndex: number,
  san: string,
  startTurnIsBlack: boolean,
  fullmoveStart: number,
): string {
  const offsetPly = plyIndex + (startTurnIsBlack ? 1 : 0);
  const moveNumber = fullmoveStart + Math.floor(offsetPly / 2);
  const isBlack = offsetPly % 2 === 1;
  return isBlack ? `${moveNumber}... ${san}` : `${moveNumber}. ${san}`;
}

/**
 * Scan comment-stripped movetext at mainline depth (outside variations) to catch
 * malformed move tokens (like `2. Nf9`) that chessops's permissive lexer silently skips.
 */
function findFirstSkippedMainlineToken(
  movetext: string,
  startTurnIsBlack: boolean,
  fullmoveStart: number,
): IllegalMoveIssue | null {
  let variationDepth = 0;
  let plyIndex = 0;
  let explicitMoveNum: string | null = null;

  const parts = movetext
    .replace(/([()])/g, ' $1 ')
    .replace(/(\$\d{1,4})/g, ' $1 ')
    .replace(/(\*|1\/2[-–—]1\/2)/g, ' $1 ')
    .replace(/([a-h][1-8]|=[nbrqkNBRQK]|[O0o]|--|[+#!?])(1[-–—]0|0[-–—]1)(?=\s|$)/g, '$1 $2')
    .split(/\s+/)
    .filter(Boolean);

  for (const part of parts) {
    if (part === '(') {
      variationDepth += 1;
      continue;
    }
    if (part === ')') {
      if (variationDepth > 0) variationDepth -= 1;
      continue;
    }
    if (variationDepth > 0) {
      continue;
    }

    if (MOVE_NUMBER_TOKEN.test(part)) {
      explicitMoveNum = part;
      continue;
    }
    if (RESULT_TOKEN.test(part) || NAG_TOKEN.test(part)) {
      explicitMoveNum = null;
      continue;
    }

    let token = part;
    let gluedMoveNum: string | null = null;
    const gluedPrefix = token.match(/^(\d+\.+)(.+)$/);
    if (gluedPrefix) {
      gluedMoveNum = gluedPrefix[1];
      token = gluedPrefix[2];
    }

    const withoutSuffix = token.replace(/[?!]{1,2}$/, '');
    if (ANCHORED_MOVE_TOKEN.test(withoutSuffix)) {
      plyIndex += 1;
      explicitMoveNum = null;
      continue;
    }

    const numPrefix = gluedMoveNum ?? explicitMoveNum;
    const label = numPrefix
      ? `${numPrefix} ${token}`
      : formatMoveLabel(plyIndex, token, startTurnIsBlack, fullmoveStart);
    return {
      ply: plyIndex + 1,
      label,
      san: token,
    };
  }

  return null;
}

function validateGameMainline(
  game: Game<PgnNodeData>,
  rawMovetext: string,
): {
  valid: boolean;
  errorMessage: string | null;
  illegalMove: IllegalMoveIssue | null;
  mainlinePlies: number;
} {
  const mainlineMoves = [...game.moves.mainline()];
  const startResult = startingPosition(game.headers);
  if (startResult.isErr) {
    return {
      valid: false,
      errorMessage: `Invalid starting position in headers (${startResult.error.message}).`,
      illegalMove: null,
      mainlinePlies: mainlineMoves.length,
    };
  }

  const pos = startResult.value;
  const startTurnIsBlack = pos.turn === 'black';
  const fullmoveStart = pos.fullmoves;

  const skippedToken = findFirstSkippedMainlineToken(
    rawMovetext,
    startTurnIsBlack,
    fullmoveStart,
  );

  let illegalMove: IllegalMoveIssue | null = null;
  for (let i = 0; i < mainlineMoves.length; i += 1) {
    const san = mainlineMoves[i].san;
    const move = parseSan(pos, san);
    if (!move) {
      const label = formatMoveLabel(i, san, startTurnIsBlack, fullmoveStart);
      illegalMove = { ply: i + 1, label, san };
      break;
    }
    pos.play(move);
  }

  if (skippedToken && (!illegalMove || skippedToken.ply <= illegalMove.ply)) {
    return {
      valid: false,
      errorMessage: `Move ${skippedToken.label} is not valid move notation.`,
      illegalMove: skippedToken,
      mainlinePlies: mainlineMoves.length,
    };
  }

  if (illegalMove) {
    return {
      valid: false,
      errorMessage: `Move ${illegalMove.label} is not legal in this position.`,
      illegalMove,
      mainlinePlies: mainlineMoves.length,
    };
  }

  return {
    valid: true,
    errorMessage: null,
    illegalMove: null,
    mainlinePlies: mainlineMoves.length,
  };
}

export function parsePgnCollection(raw: string): ParsedCollectionResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { games: [], isEmpty: true };
  }

  const preprocessed = convertSemicolonComments(trimmed);
  const parsedGames = parsePgn(preprocessed);
  const rawMovetexts = extractGameMovetexts(preprocessed);

  const games: ParsedGameInfo[] = parsedGames.map((game, index) => {
    const white = game.headers.get('White')?.trim() || 'White';
    const black = game.headers.get('Black')?.trim() || 'Black';
    const event = game.headers.get('Event')?.trim() || '';
    const date = game.headers.get('Date')?.trim() || '';
    const round = game.headers.get('Round')?.trim() || '';
    const result = game.headers.get('Result')?.trim() || '*';

    const treeInfo = inspectNodeTree(game.moves);
    const hasComments = treeInfo.hasComments || (game.comments?.length ?? 0) > 0;
    const validation = validateGameMainline(game, rawMovetexts[index] ?? '');

    const playersPart = `${white} vs ${black}`;
    const roundPart = round && round !== '?' ? ` · Rd ${round}` : '';
    const resultPart = result && result !== '*' ? ` (${result})` : '';
    const summaryLabel = `${index + 1}. ${playersPart}${roundPart}${resultPart}`;

    return {
      index,
      game,
      white,
      black,
      event,
      date,
      round,
      result,
      summaryLabel,
      mainlinePlies: validation.mainlinePlies,
      hasVariations: treeInfo.hasVariations,
      hasComments,
      hasClocks: treeInfo.hasClocks,
      valid: validation.valid,
      errorMessage: validation.errorMessage,
      illegalMove: validation.illegalMove,
    };
  });

  return { games, isEmpty: false };
}

export function exportCleanPgn(
  game: Game<PgnNodeData>,
  options: { mainlineOnly?: boolean } = {},
): string {
  if (!options.mainlineOnly) {
    return makePgn(game).trim();
  }

  const root = new Node<PgnNodeData>();
  let cursor: Node<PgnNodeData> = root;
  for (const data of game.moves.mainline()) {
    const next = new ChildNode<PgnNodeData>({ san: data.san });
    cursor.children.push(next);
    cursor = next;
  }

  const mainlineGame: Game<PgnNodeData> = {
    headers: new Map(game.headers),
    comments: [],
    moves: root,
  };
  return makePgn(mainlineGame).trim();
}

export function buildGameFilename(info: ParsedGameInfo): string {
  const slug = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28);

  const w = slug(info.white) || 'white';
  const b = slug(info.black) || 'black';
  const datePart =
    info.date && /^\d{4}\.\d{2}\.\d{2}$/.test(info.date)
      ? `-${info.date.replace(/\./g, '-')}`
      : '';
  return `${w}-vs-${b}${datePart}.pgn`;
}

/** Symmetric UTF-8 byte cap enforced identically by both encodePgnHash and decodePgnHash. */
export const MAX_HASH_PGN_BYTES = 12000;
const MAX_HASH_BASE64_CHARS = Math.ceil(MAX_HASH_PGN_BYTES / 3) * 4;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input: string): Uint8Array | null {
  try {
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
    const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
    const binary = atob(normalized + pad);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export function encodePgnHash(
  pgn: string,
): { ok: true; hash: string } | { ok: false; reason: 'empty' | 'too-large' } {
  const trimmed = pgn.trim();
  if (!trimmed) {
    return { ok: false, reason: 'empty' };
  }
  const bytes = new TextEncoder().encode(trimmed);
  if (bytes.length > MAX_HASH_PGN_BYTES) {
    return { ok: false, reason: 'too-large' };
  }
  const encoded = bytesToBase64Url(bytes);
  return { ok: true, hash: `#pgn=${encoded}` };
}

export function decodePgnHash(hash: string): string | null {
  if (!hash) return null;
  const clean = hash.startsWith('#') ? hash.slice(1) : hash;
  const params = new URLSearchParams(clean);
  const raw = params.get('pgn');
  if (!raw || raw.length > MAX_HASH_BASE64_CHARS) return null;
  const bytes = base64UrlToBytes(raw);
  if (!bytes || bytes.length > MAX_HASH_PGN_BYTES) return null;
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim();
    return decoded || null;
  } catch {
    return null;
  }
}
