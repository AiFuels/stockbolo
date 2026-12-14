// The Actions book (what the voice agent can do, and how often it did) and the Activity book (every
// change and the conversation, newest first). Both are drawn by panels.ts.
import { getState } from '../../store';
import { convoHooks } from '../../convo';
import { panels, panelsReady, type Book } from '../view-state';

function panelBook(summary: Book['summary'], body: string, draw: (p: typeof import('../../panels'), s: ReturnType<typeof getState>) => void): Book {
  return {
    summary,
    mount(page) {
      page.innerHTML = body;
      panelsReady().then((p) => { if (page.isConnected) draw(p, getState()); });
    },
    update(_page, s) { const p = panels(); if (p) draw(p, s); },
  };
}

export const actions = panelBook(
  () => '<span>What the voice agent can do on its own</span>',
  '<div class="tab tools on" id="tab-tools"></div>',
  (p, s) => p.renderTools(s),
);

export const activity = panelBook(
  (s) => `<span><b>${s.log.length}</b> events</span><span>Voice and on-screen changes, newest first</span>`,
  '<div class="tab log on" id="tab-log"></div>',
  (p, s) => p.renderLog(s),
);

// The Activity book shows the conversation too; refresh it (at most twice a second) while it is open.
let convoTimer = 0;
convoHooks.changed = () => {
  if (convoTimer || !document.getElementById('tab-log')) return;
  convoTimer = window.setTimeout(() => { convoTimer = 0; panelsReady().then((p) => p.renderLog(getState())); }, 500);
};
