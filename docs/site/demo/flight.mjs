/**
 * What the app does when you press Send, drawn with the app's own characters: the request's
 * letters leave their fields, wait as a stream in the response pane, then land as the response.
 * It only draws over the app. The real text is underneath and is what assistive tech reads.
 */
const LIMIT = 520;
const LIFT = 300;     // A request letter's trip to the response pane.
const LAND = 300;     // A response letter's trip to its own place.
const SPREAD = 340;   // First to last letter.
const ease = t => 1 - (1 - t) ** 3;
const clamp = t => Math.min(1, Math.max(0, t));
const CELL = 8.4;     // Column width of the waiting stream.

/** Where each visible letter of rendered text sits. */
function textGlyphs(node, bounds, limit) {
  const glyphs = [], range = document.createRange(), style = getComputedStyle(node);
  const font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  for (let text; (text = walker.nextNode());) {
    const color = getComputedStyle(text.parentElement).color;
    for (let i = 0; i < text.length && glyphs.length < limit; i++) {
      const char = text.data[i];
      if (/\s/.test(char)) continue;
      range.setStart(text, i); range.setEnd(text, i + 1);
      const box = range.getBoundingClientRect();
      if (box.top > bounds.bottom) return glyphs;
      if (box.bottom < bounds.top || box.right > bounds.right + 1) continue;
      glyphs.push({ char, x: box.left, y: box.top + box.height / 2, font, color });
    }
  }
  return glyphs;
}
/** Form fields have no text nodes, so measure their value the way the browser lays it out. */
function fieldGlyphs(field, context, limit) {
  const glyphs = [], box = field.getBoundingClientRect(), style = getComputedStyle(field);
  if (!box.width) return glyphs;
  const font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`, size = parseFloat(style.fontSize);
  const left = box.left + parseFloat(style.paddingLeft), line = parseFloat(style.lineHeight) || size * 1.2;
  const multiline = field.tagName === 'TEXTAREA';
  context.font = font;
  field.value.split('\n').forEach((text, row) => {
    const y = multiline ? box.top + parseFloat(style.paddingTop) + (row + .5) * line - field.scrollTop : box.top + box.height / 2;
    if (y < box.top || y > box.bottom) return;
    for (let i = 0; i < text.length && glyphs.length < limit; i++) {
      const x = left + context.measureText(text.slice(0, i)).width;
      if (/\s/.test(text[i]) || x > box.right - 8) continue;
      glyphs.push({ char: text[i], x, y, font, color: style.color });
    }
  });
  return glyphs;
}

export function createFlight(root = document.documentElement) {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let canvas, context, frame = 0, phase = null, letters = [], began = 0, pane = null, guard = 0;

  function stop() {
    cancelAnimationFrame(frame); clearTimeout(guard);
    frame = 0; phase = null; letters = [];
    canvas?.remove();
    delete root.dataset.flight;
  }
  function open() {
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.className = 'demo-flight';
      canvas.setAttribute('aria-hidden', 'true');
      context = canvas.getContext('2d');
    }
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = innerWidth * ratio; canvas.height = innerHeight * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.textBaseline = 'middle';
    document.body.append(canvas);
  }
  /** A place in the waiting stream: the request's own lines, moving through the pane in reading order. */
  function stream(letter, now) {
    const span = pane.columns * CELL, travelled = (now - began) * (.045 + letter.row % 3 * .014);
    const x = (letter.column * CELL + travelled) % span;
    return { x: pane.left + 24 + x, y: pane.top + letter.row * 20 + 30 + Math.sin(x / 38 + letter.row * .8 - now / 190) * 3.5 };
  }
  function draw(now) {
    context.clearRect(0, 0, innerWidth, innerHeight);
    let font = '', done = 0;
    for (const letter of letters) {
      let x, y, alpha, char = letter.char;
      if (phase === 'send') {
        const t = clamp((now - began - letter.delay) / LIFT), to = stream(letter, now), k = ease(t);
        if (!t) continue;
        x = letter.x + (to.x - letter.x) * k; y = letter.y + (to.y - letter.y) * k;
        alpha = (letter.ghost ? 0 : .9 * (1 - k)) + (.18 + .3 * (1 + Math.sin(x / 60 - now / 240 + letter.row * .5)) / 2) * k;
      } else {
        const t = clamp((now - began - letter.delay) / LAND), k = ease(t);
        if (t === 1) done++;
        x = letter.from.x + (letter.x - letter.from.x) * k; y = letter.from.y + (letter.y - letter.from.y) * k;
        if (t < .4) char = letter.from.char;
        alpha = letter.from.alpha + (1 - letter.from.alpha) * k;
      }
      if (letter.font !== font) context.font = font = letter.font;
      context.globalAlpha = alpha; context.fillStyle = letter.color;
      context.fillText(char, x, y);
    }
    if (phase === 'land' && done === letters.length) return stop();
    frame = requestAnimationFrame(draw);
  }
  const target = () => document.querySelector('.response-pane');
  const run = then => requestAnimationFrame(() => {
    // The app draws its next state first; this measures it before the browser paints.
    if (still.matches || document.hidden) stop(); else then();
  });

  function send() {
    stop();
    run(() => {
      const element = target(), url = document.getElementById('requestUrl');
      if (!element || !url) return;
      pane = element.getBoundingClientRect();
      const toolbar = element.querySelector('.response-toolbar')?.getBoundingClientRect();
      pane = { left: pane.left, top: toolbar?.bottom ?? pane.top, width: pane.width, height: pane.bottom - (toolbar?.bottom ?? pane.top) };
      if (pane.width < 80 || pane.height < 40) return;
      open();
      const body = document.querySelector('textarea[aria-label="Request body"]');
      letters = [...fieldGlyphs(url, context, 80), ...(body ? fieldGlyphs(body, context, 160) : [])];
      if (!letters.length) return stop();
      pane.columns = Math.floor((pane.width - 48) / CELL);
      const rows = Math.max(1, Math.min(7, Math.floor((pane.height - 30) / 20)));
      // The request repeats until it fills the rows, so the stream has the grain of its text.
      const source = letters, total = Math.min(rows * pane.columns, 420);
      letters = Array.from({ length: total }, (_, i) => {
        const letter = source[i % source.length], row = Math.floor(i / pane.columns);
        return { ...letter, delay: (i % source.length) / source.length * 150 + row * 14, row, column: i % pane.columns, ghost: i >= source.length };
      });
      phase = 'send'; began = performance.now(); root.dataset.flight = 'send';
      guard = setTimeout(stop, 4000);
      frame = requestAnimationFrame(draw);
    });
  }
  function land() {
    if (phase !== 'send') return stop();
    run(() => {
      const element = target(), now = performance.now();
      const metrics = element?.querySelector('.metrics'), body = element?.querySelector('.response-body');
      if (!metrics || !body || !letters.length) return stop();
      const bounds = element.getBoundingClientRect();
      const waiting = letters.map(letter => ({ char: letter.char, alpha: .45, ...stream(letter, now) }));
      const first = textGlyphs(metrics, bounds, 40), rest = textGlyphs(body, bounds, LIMIT);
      // Status, time and size settle first, then the body from its first line down.
      letters = [
        ...first.map((letter, i) => ({ ...letter, delay: i / first.length * 160 })),
        ...rest.map((letter, i) => ({ ...letter, delay: 120 + i / rest.length * SPREAD })),
      ].map((letter, i) => ({ ...letter, from: { ...waiting[i % waiting.length], alpha: i < waiting.length ? .35 : 0 } }));
      cancelAnimationFrame(frame);
      phase = 'land'; began = now; root.dataset.flight = 'land';
      frame = requestAnimationFrame(draw);
    });
  }
  // Anything that moves the text under the drawing ends the drawing.
  const settle = () => { if (phase === 'land') stop(); };
  for (const type of ['pointerdown', 'keydown', 'wheel', 'scroll']) addEventListener(type, settle, { capture: true, passive: true });
  addEventListener('resize', stop);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  return { send, land, stop };
}
