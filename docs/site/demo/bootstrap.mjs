import { createDemoClient, SCENARIOS, VIEWS } from './client.mjs';
import { createFlight } from './flight.mjs';

// The app makes its ids with crypto.randomUUID, which browsers leave out on plain http previews.
if (!crypto.randomUUID) crypto.randomUUID = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = bytes[6] & 15 | 64; bytes[8] = bytes[8] & 63 | 128;
  return [...bytes].map((byte, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + byte.toString(16).padStart(2, '0')).join('');
};

// The app brings its open tab into view. From a frame, the browser would scroll the page around it too,
// so this moves only the boxes inside the frame, and only as far as needed.
Element.prototype.scrollIntoView = function () {
  for (let box = this.parentElement; box && box !== document.documentElement; box = box.parentElement) {
    if (getComputedStyle(box).overflow === 'visible') continue;
    const item = this.getBoundingClientRect(), edge = box.getBoundingClientRect();
    const top = item.top - edge.top - box.clientTop, left = item.left - edge.left - box.clientLeft;
    const nearest = (start, size, room) => start < 0 ? start : Math.max(0, Math.min(start, start + size - room));
    box.scrollBy(nearest(left, item.width, box.clientWidth), nearest(top, item.height, box.clientHeight));
  }
};

const channel = 'free-rider-demo';
const query = new URLSearchParams(location.search);
const locale = query.get('lang') === 'en' ? 'en' : 'ko';
const view = VIEWS.includes(query.get('view')) ? query.get('view') : 'request';
const text = locale === 'en' ? {
  ready: 'Sample workspace · Nothing leaves this demo',
  missing: 'This sample request was removed. Reset the demo to restore it.',
  failed: 'The demo could not start. Reload to try again.',
} : {
  ready: '샘플 워크스페이스 · 외부 API로 전송되지 않습니다',
  missing: '샘플 요청이 삭제됐습니다. 초기화하면 다시 체험할 수 있습니다.',
  failed: '데모를 시작하지 못했습니다. 다시 불러와 주세요.',
};
const post = payload => {
  if (window.parent !== window) window.parent.postMessage({ channel, ...payload }, location.origin);
};
function selectScenario(id, focus = false) {
  const scenario = SCENARIOS.find(item => item.id === id);
  if (!scenario) return false;
  const tab = [...document.querySelectorAll('#workTabs .work-tab')]
    .find(tab => tab.querySelector('.label')?.textContent === scenario.name);
  const tree = [...document.querySelectorAll('#tree button.tree-label')]
    .find(button => button.textContent === scenario.method + scenario.name);
  const target = tab || tree;
  if (!target) {
    document.getElementById('status').textContent = text.missing;
    post({ type: 'note', code: 'reset-required' });
    return false;
  }
  target.click();
  if (id === 'login') [...document.querySelectorAll('.request-pane button')]
    .find(button => button.textContent === 'Body')?.click();
  if (focus) document.getElementById('sendRequest')?.focus({ preventScroll: true });
  return true;
}

/** Opens a dialog for show: no focus grab from the page around the demo. */
function withoutFocus(run) {
  const dialog = document.getElementById('dialog'), { focus } = HTMLElement.prototype;
  dialog.showModal = () => dialog.setAttribute('open', '');
  HTMLElement.prototype.focus = () => {};
  run();
  setTimeout(() => { delete dialog.showModal; HTMLElement.prototype.focus = focus; }, 120);
}
/** The main step of each screen, pressed once when the screen comes into view. */
function play() {
  if (view === 'request') document.getElementById('sendRequest')?.click();
  if (view === 'ride') {
    document.getElementById('runSelected')?.click();
    // On a phone the steps are below the fold, so the results would arrive unseen.
    const scroller = document.getElementById('view');
    if (innerWidth < 761) scroller.scrollTo({ top: scroller.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  if (view === 'git') withoutFocus(() => document.getElementById('gitCommit')?.click());
  if (view === 'spec') {
    document.querySelector('[data-view="spec"] .primary')?.click();
    setTimeout(() => {
      document.querySelector('.sync-change')?.setAttribute('open', '');
      // Scrolls this screen only: scrollIntoView would move the page around it too.
      const review = document.querySelector('.sync-review'), scroller = document.getElementById('view');
      if (review) scroller.scrollTop += review.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 20;
    }, 60);
  }
}

export async function startDemo(scripts) {
  try {
    document.documentElement.lang = locale;
    document.documentElement.dataset.demoView = view;
    let played = false;
    const flight = view === 'request' ? createFlight() : null;
    const samples = ['spec', 'git'].includes(view) ? (await import('./samples.mjs')).default : null;
    window.client = createDemoClient({
      view, samples, delay: view === 'request' ? 620 : 420,
      onEvent: event => {
        // A visitor who already pressed Send does not need the opening one.
        if (event.type === 'request-start') { played = true; flight?.send(); }
        else if (event.type === 'response') flight?.land();
        else if (event.type === 'cancelled') flight?.stop();
        post(event);
      },
      copy: navigator.clipboard ? text => navigator.clipboard.writeText(text) : undefined,
    });
    // Installing the adapter BEFORE evaluating app.js is essential: it captures window.client.
    for (const script of scripts) await import(script);
    await window.appReady;
    if (view === 'request') selectScenario('login');
    document.getElementById('appVersion').textContent = 'BROWSER DEMO';
    document.getElementById('status').textContent = text.ready;
    document.getElementById('saveWorkspace').title = locale === 'en'
      ? 'Save in this session only. Reset clears all changes.' : '현재 세션에만 저장합니다. 초기화하면 변경 내용이 지워집니다.';
    let selected = null;
    const syncSelection = () => {
      document.getElementById('requestUrl')?.setAttribute('aria-label', 'Request URL');
      const name = document.querySelector('.request-heading strong')?.textContent;
      const id = SCENARIOS.find(scenario => scenario.name === name)?.id || null;
      if (selected !== id) { selected = id; post({ type: 'selection', scenario: id }); }
    };
    const observer = new MutationObserver(syncSelection);
    observer.observe(document.getElementById('view'), { childList: true, subtree: true });
    syncSelection();
    const receive = event => {
      // No wildcard messaging or arbitrary commands from other frames.
      if (event.source !== parent || event.origin !== location.origin || event.data?.channel !== channel) return;
      if (event.data.type === 'select' && SCENARIOS.some(s => s.id === event.data.scenario)) {
        selectScenario(event.data.scenario);
      } else if (event.data.type === 'play' && !played) {
        played = true;
        play();
      }
    };
    window.addEventListener('message', receive);
    window.addEventListener('pagehide', () => {
      observer.disconnect();
      window.removeEventListener('message', receive);
      window.client.cancel();
    }, { once: true });
    document.documentElement.dataset.demoReady = 'true';
    post({ type: 'ready', scenario: selected });
  } catch (error) {
    console.error('Free Rider demo bootstrap failed:', error);
    const status = document.getElementById('status');
    if (status) status.textContent = text.failed;
    document.documentElement.dataset.demoError = 'true';
    post({ type: 'error' });
  }
}
