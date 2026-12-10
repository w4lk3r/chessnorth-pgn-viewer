# ChessNorth PGN Viewer

A standalone, browser-only PGN game viewer, validator, and cleaner built with open-source components from the lichess project (`@lichess-org/pgn-viewer`, `@lichess-org/chessground`, and `chessops`).

## Features

- **100% client-side**: No accounts, no backend database, no analytics. Shareable links store PGN data in the URL `#pgn=` fragment so browsers never send it to a server.
- **Interactive replay**: Full variation tree navigation, inline comments, NAG glyphs, clock annotations, board flip, and keyboard navigation (`←` / `→` / `f`).
- **Multi-game files**: Paste or open `.pgn` files containing multiple games and switch between them.
- **Validation**: Detects illegal moves along the mainline and reports the exact move number and notation.
- **Clean PGN export**: Normalize and copy/download valid PGN with comments, variations, NAGs, and `[%clk]` preserved (plus an optional **Mainline only** export mode).
- **Embed mode**: Supports `?embed=1` (and `/embed`) with automatic `postMessage` height reporting for iframe integration into [ChessNorth](https://chessca.com/tools/pgn-viewer).

## Development

```bash
npm install
npm test
npm run typecheck
npm run dev
npm run build
```

## Deployment (Cloudflare Pages)

- Build command: `npm run build`
- Build output directory: `dist`
- Custom domain: `pgn.chessca.com`

## License

Licensed under **GNU GPL-3.0-or-later**. See [LICENSE](./LICENSE) and [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
