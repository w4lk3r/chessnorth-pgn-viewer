import LichessPgnViewer from '@lichess-org/pgn-viewer';
import '../node_modules/@lichess-org/pgn-viewer/dist/lichess-pgn-viewer.css';
import {
  SAMPLE_PGNS,
  buildGameFilename,
  decodePgnHash,
  encodePgnHash,
  exportCleanPgn,
  parsePgnCollection,
  type ParsedGameInfo,
} from './pgn';
import './styles.css';

const REPO_URL = 'https://github.com/w4lk3r/chessnorth-pgn-viewer';
const MAIN_SITE_URL = 'https://chessca.com/tools/pgn-viewer';

const isEmbed =
  new URLSearchParams(window.location.search).get('embed') === '1' ||
  window.location.pathname.replace(/\/+$/, '') === '/embed';

if (isEmbed) {
  document.body.classList.add('is-embed');
}

const initialHashPgn = decodePgnHash(window.location.hash);
let rawPgn = initialHashPgn ?? SAMPLE_PGNS[0].pgn;
let selectedGameIndex = 0;
let mainlineOnly = false;
let feedbackText = '';
let feedbackTimer: number | null = null;

const app = document.getElementById('app');
if (!app) {
  throw new Error('Missing #app mount container');
}

app.innerHTML = `
  <div class="pv-shell">
    <header class="pv-header">
      <div>
        <p class="pv-eyebrow">ChessNorth Standalone Tool</p>
        <h1>PGN Viewer &amp; Cleaner</h1>
      </div>
      <div class="pv-header-links">
        <a class="pv-link" href="${MAIN_SITE_URL}" target="_top" rel="noopener">Back to ChessNorth</a>
      </div>
    </header>

    <div class="pv-toolbar">
      <div class="pv-toolbar-group" id="pv-samples"></div>
      <div class="pv-toolbar-group">
        <label class="pv-btn pv-file-label">
          <span>Open .pgn file</span>
          <input id="pv-file" class="pv-file-input" type="file" accept=".pgn,text/plain" />
        </label>
        <button id="pv-clear" class="pv-btn" type="button">Clear</button>
      </div>
    </div>

    <main class="pv-workspace">
      <section class="pv-card pv-board-card" aria-label="Interactive chessboard">
        <div id="pv-viewer-host" class="pv-viewer-host"></div>
      </section>

      <aside class="pv-card" aria-label="PGN input and export">
        <div id="pv-status" class="pv-status pv-status-ok" role="status" aria-live="polite"></div>

        <div id="pv-game-picker-wrap" hidden>
          <label class="pv-section-label" for="pv-game-select">Games in this file</label>
          <select id="pv-game-select" class="pv-select"></select>
        </div>

        <label class="pv-section-label" for="pv-textarea">Paste PGN or drop a .pgn file</label>
        <textarea id="pv-textarea" class="pv-textarea" spellcheck="false" aria-label="PGN input"></textarea>

        <div class="pv-export-box">
          <label class="pv-checkbox">
            <input id="pv-mainline-only" type="checkbox" />
            <span>Mainline only (removes variations, comments, and clock tags)</span>
          </label>
          <div class="pv-actions">
            <button id="pv-copy-clean" class="pv-btn pv-btn-primary" type="button">Copy clean PGN</button>
            <button id="pv-download" class="pv-btn" type="button">Download .pgn</button>
            <button id="pv-copy-link" class="pv-btn" type="button">Copy share link</button>
          </div>
          <p id="pv-feedback" class="pv-feedback" role="status" aria-live="polite"></p>
          <p class="pv-hint">
            Everything runs in your browser. Share links store the game in the URL <code>#pgn=</code> fragment and never upload it. Use the board menu (⋮) to flip the board or open the current position on Lichess.
          </p>
        </div>
      </aside>
    </main>

    <footer class="pv-footer">
      <span>Built with open-source components from the lichess project. Not affiliated with lichess.org.</span>
      <span class="pv-footer-links">
        <a class="pv-link" href="/THIRD_PARTY_NOTICES.txt" target="_blank" rel="noopener noreferrer">Third-party licenses</a>
        <a class="pv-link" href="${REPO_URL}" target="_blank" rel="noopener noreferrer">Source code (GPL-3.0)</a>
      </span>
    </footer>
  </div>
`;

const shellEl = app.querySelector<HTMLElement>('.pv-shell')!;
const samplesEl = document.getElementById('pv-samples')!;
const fileInput = document.getElementById('pv-file') as HTMLInputElement;
const clearBtn = document.getElementById('pv-clear') as HTMLButtonElement;
const viewerHost = document.getElementById('pv-viewer-host')!;
const statusEl = document.getElementById('pv-status')!;
const gamePickerWrap = document.getElementById('pv-game-picker-wrap')!;
const gameSelect = document.getElementById('pv-game-select') as HTMLSelectElement;
const textarea = document.getElementById('pv-textarea') as HTMLTextAreaElement;
const mainlineCheckbox = document.getElementById('pv-mainline-only') as HTMLInputElement;
const copyCleanBtn = document.getElementById('pv-copy-clean') as HTMLButtonElement;
const downloadBtn = document.getElementById('pv-download') as HTMLButtonElement;
const copyLinkBtn = document.getElementById('pv-copy-link') as HTMLButtonElement;
const feedbackEl = document.getElementById('pv-feedback')!;

let activeGames: ParsedGameInfo[] = [];

function showFeedback(message: string): void {
  feedbackText = message;
  feedbackEl.textContent = feedbackText;
  if (feedbackTimer !== null) {
    window.clearTimeout(feedbackTimer);
  }
  feedbackTimer = window.setTimeout(() => {
    feedbackEl.textContent = '';
    feedbackTimer = null;
  }, 4000);
}

function getSelectedGame(): ParsedGameInfo | null {
  if (activeGames.length === 0) return null;
  const clamped = Math.min(Math.max(selectedGameIndex, 0), activeGames.length - 1);
  return activeGames[clamped] ?? null;
}

function mountViewer(pgnText: string): void {
  viewerHost.innerHTML = '';
  const mountNode = document.createElement('div');
  viewerHost.appendChild(mountNode);
  LichessPgnViewer(mountNode, {
    pgn: pgnText || '*',
    showPlayers: 'auto',
    showMoves: 'auto',
    showClocks: true,
    showControls: true,
    keyboardToMove: true,
    drawArrows: true,
    lichess: false,
    menu: {
      getPgn: { enabled: true },
      analysisBoard: { enabled: true },
      practiceWithComputer: { enabled: false },
    },
  });
}

function renderState(): void {
  const parsed = parsePgnCollection(rawPgn);
  activeGames = parsed.games;
  if (selectedGameIndex >= activeGames.length) {
    selectedGameIndex = 0;
  }

  if (activeGames.length > 1) {
    gamePickerWrap.hidden = false;
    gameSelect.innerHTML = '';
    for (const item of activeGames) {
      const opt = document.createElement('option');
      opt.value = String(item.index);
      opt.textContent = item.summaryLabel;
      if (item.index === selectedGameIndex) opt.selected = true;
      gameSelect.appendChild(opt);
    }
  } else {
    gamePickerWrap.hidden = true;
  }

  const current = getSelectedGame();
  const hasGame = current !== null;
  copyCleanBtn.disabled = !hasGame;
  downloadBtn.disabled = !hasGame;
  copyLinkBtn.disabled = !hasGame;

  if (parsed.isEmpty || !current) {
    statusEl.className = 'pv-status pv-status-ok';
    statusEl.textContent = 'Paste a PGN or choose a sample above to begin.';
    mountViewer('*');
    reportEmbedHeight();
    return;
  }

  const fullMoves = Math.ceil(current.mainlinePlies / 2);
  if (current.valid) {
    const extras: string[] = [];
    if (current.hasVariations) extras.push('variations');
    if (current.hasComments) extras.push('comments');
    if (current.hasClocks) extras.push('clocks');
    const extrasText = extras.length > 0 ? ` · includes ${extras.join(', ')}` : '';
    statusEl.className = 'pv-status pv-status-ok';
    statusEl.textContent = `Valid mainline (${fullMoves} ${fullMoves === 1 ? 'move' : 'moves'}${extrasText}).`;
  } else {
    statusEl.className = 'pv-status pv-status-warn';
    statusEl.textContent = current.errorMessage ?? 'This PGN contains an invalid move.';
  }

  const normalizedForViewer = exportCleanPgn(current.game, { mainlineOnly: false });
  mountViewer(normalizedForViewer);
  reportEmbedHeight();
}

for (const sample of SAMPLE_PGNS) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pv-btn';
  btn.textContent = sample.label;
  btn.addEventListener('click', () => {
    rawPgn = sample.pgn;
    selectedGameIndex = 0;
    textarea.value = rawPgn;
    renderState();
  });
  samplesEl.appendChild(btn);
}

textarea.value = rawPgn;

let inputDebounce: number | null = null;

function flushPendingInput(): void {
  const hadPendingTimer = inputDebounce !== null;
  if (inputDebounce !== null) {
    window.clearTimeout(inputDebounce);
    inputDebounce = null;
  }
  if (hadPendingTimer || textarea.value !== rawPgn) {
    rawPgn = textarea.value;
    selectedGameIndex = 0;
    renderState();
  }
}

textarea.addEventListener('input', () => {
  if (inputDebounce !== null) window.clearTimeout(inputDebounce);
  inputDebounce = window.setTimeout(() => {
    inputDebounce = null;
    rawPgn = textarea.value;
    selectedGameIndex = 0;
    renderState();
  }, 180);
});

textarea.addEventListener('dragover', (event) => {
  event.preventDefault();
  textarea.classList.add('pv-drop-active');
});

textarea.addEventListener('dragleave', () => {
  textarea.classList.remove('pv-drop-active');
});

textarea.addEventListener('drop', (event) => {
  event.preventDefault();
  textarea.classList.remove('pv-drop-active');
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  file.text().then((text) => {
    rawPgn = text;
    selectedGameIndex = 0;
    textarea.value = rawPgn;
    renderState();
    showFeedback(`Loaded ${file.name}.`);
  });
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  file.text().then((text) => {
    rawPgn = text;
    selectedGameIndex = 0;
    textarea.value = rawPgn;
    renderState();
    showFeedback(`Loaded ${file.name}.`);
  });
  fileInput.value = '';
});

clearBtn.addEventListener('click', () => {
  rawPgn = '';
  selectedGameIndex = 0;
  textarea.value = '';
  renderState();
  textarea.focus();
});

gameSelect.addEventListener('change', () => {
  selectedGameIndex = Number.parseInt(gameSelect.value, 10) || 0;
  renderState();
});

mainlineCheckbox.addEventListener('change', () => {
  mainlineOnly = mainlineCheckbox.checked;
});

copyCleanBtn.addEventListener('click', async () => {
  flushPendingInput();
  const current = getSelectedGame();
  if (!current) return;
  const out = exportCleanPgn(current.game, { mainlineOnly });
  try {
    await navigator.clipboard.writeText(out);
    showFeedback(mainlineOnly ? 'Copied mainline-only PGN.' : 'Copied clean PGN.');
  } catch {
    showFeedback('Clipboard unavailable — use Download .pgn instead.');
  }
});

downloadBtn.addEventListener('click', () => {
  flushPendingInput();
  const current = getSelectedGame();
  if (!current) return;
  const out = exportCleanPgn(current.game, { mainlineOnly });
  const blob = new Blob([out + '\n'], { type: 'application/x-chess-pgn;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = buildGameFilename(current);
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showFeedback(`Downloaded ${a.download}.`);
});

copyLinkBtn.addEventListener('click', async () => {
  flushPendingInput();
  const current = getSelectedGame();
  if (!current) return;
  const out = exportCleanPgn(current.game, { mainlineOnly });
  const encoded = encodePgnHash(out);
  if (!encoded.ok) {
    showFeedback('This PGN is too long for a URL share link — use Download .pgn instead.');
    return;
  }
  const baseUrl = `${window.location.origin}/`;
  const shareUrl = `${baseUrl}${encoded.hash}`;
  if (!isEmbed) {
    window.history.replaceState(null, '', encoded.hash);
  }
  try {
    await navigator.clipboard.writeText(shareUrl);
    showFeedback('Copied share link (game stays inside the URL #pgn fragment).');
  } catch {
    showFeedback('Clipboard unavailable — link updated in address bar.');
  }
});

let heightRaf: number | null = null;
function reportEmbedHeight(): void {
  if (!isEmbed || window.parent === window) return;
  if (heightRaf !== null) window.cancelAnimationFrame(heightRaf);
  heightRaf = window.requestAnimationFrame(() => {
    heightRaf = null;
    // Measure the content wrapper rather than documentElement.scrollHeight so height shrinks when widened
    const height = Math.ceil(shellEl.getBoundingClientRect().height) + 8;
    if (height > 8) {
      window.parent.postMessage({ type: 'chessnorth-pgn-height', height }, '*');
    }
  });
}

if (isEmbed) {
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => reportEmbedHeight());
    observer.observe(shellEl);
  }
  window.addEventListener('resize', () => reportEmbedHeight());
  window.addEventListener('load', () => reportEmbedHeight());
  window.addEventListener('message', (event) => {
    if (
      event.data &&
      typeof event.data === 'object' &&
      (event.data as { type?: unknown }).type === 'chessnorth-pgn-request-height'
    ) {
      reportEmbedHeight();
    }
  });
  window.setTimeout(() => reportEmbedHeight(), 250);
}

window.addEventListener('hashchange', () => {
  const fromHash = decodePgnHash(window.location.hash);
  if (fromHash && fromHash !== rawPgn) {
    rawPgn = fromHash;
    selectedGameIndex = 0;
    textarea.value = rawPgn;
    renderState();
  }
});

renderState();
