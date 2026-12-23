/** Concurrent requests for the browser demo: the same events the app sends, from simulated answers. */
const pause = delay => new Promise(resolve => setTimeout(resolve, delay));

// answer(request, environment, collection, interceptors, values): the simulated response, or an error.
export function createDemoConcurrent({ answer, step = 40 }) {
  const runs = new Map(), plans = new Map();
  let listener = () => {}, busy = false;
  const valuesOf = ({ rows = [] }, index) => ({ $index: String(index + 1), ...(rows.length ? rows[index % rows.length] : {}) });
  const ask = (config, index) => answer(config.request, config.environment, config.collection, config.interceptors, valuesOf(config, index));
  const view = ({ answers: _answers, config: _config, stop: _stop, ...run }) => structuredClone(run);

  async function play(run) {
    const { mode, concurrency } = run.options, groups = new Map();
    const change = (index, part, samples = {}) => {
      Object.assign(run.rows[index], part);
      Object.assign(run.samples, samples);
      listener({ id: run.id, phase: run.phase, changed: { [index]: { ...run.rows[index] } }, samples, connections: run.connections });
    };
    await pause(step * 4);
    Object.assign(run, { phase: 'sending', connections: mode === 'race' ? 1 : concurrency });
    const sendOne = async (index, sentAt) => {
      change(index, { state: 'sent', sentAt });
      const wait = 60 + (index * 37) % 90;
      await pause(wait);
      if (run.stop) return change(index, { state: 'lost', error: 'Stopped.' });
      const response = run.answers[index] = ask(run.config, index);
      const key = response.status + response.body;
      if (!groups.has(key)) groups.set(key, groups.size);
      const exact = groups.get(key);
      change(index, { state: 'done', status: response.status, elapsed: wait, bytes: response.bytes, exact, loose: exact },
        { [exact]: { exact, preview: response.body.replace(/\s+/g, ' ').slice(0, 200), binary: '' } });
    };
    if (mode === 'race') await Promise.all(run.rows.map(({ index }) => sendOne(index, index * 0.004)));
    else {
      const started = performance.now();
      let next = 0;
      await Promise.all(Array.from({ length: concurrency }, async () => {
        while (next < run.rows.length && !run.stop) { const index = next++; await sendOne(index, performance.now() - started); }
      }));
    }
    for (const row of run.rows) if (row.state === 'waiting') row.state = 'unsent';
    Object.assign(run, { phase: run.stop ? 'stopped' : 'done', protocol: 'HTTP/2', oneWrite: mode === 'race', written: 0.04 });
    busy = false;
    listener(view(run));
  }

  return {
    onConcurrentEvent: callback => { listener = callback; return () => { listener = () => {}; }; },
    'concurrent-plan': async config => {
      const { mode, concurrency, total, expect } = config.options, url = new URL(ask(config, 0).url);
      const id = crypto.randomUUID();
      plans.set(id, structuredClone(config));
      return { id, mode, concurrency, total, expect, script: false, scriptMoves: false, rows: config.rows?.length || 0,
        targets: [{ method: String(config.request.method).toUpperCase(), origin: url.origin, path: url.pathname, paths: 1, count: total, local: true, passedTo: '' }] };
    },
    'concurrent-current': async () => null, // A page that is opened again starts the demo over.
    'concurrent-start': async planId => {
      if (busy) throw new Error('A demo run is already going.');
      const config = plans.get(planId);
      if (!config) throw new Error('Nothing was confirmed.');
      plans.delete(planId);
      const url = new URL(ask(config, 0).url);
      busy = true;
      const run = { id: crypto.randomUUID(), sent: { environment: config.environment?.name || '', targets: [{ method: String(config.request.method).toUpperCase(), origin: url.origin, path: url.pathname, paths: 1 }] }, phase: 'preparing', options: config.options, samples: {}, connections: 0, protocol: '', oneWrite: false, written: 0, error: '', startedAt: Date.now(), config, answers: [], stop: false,
        rows: Array.from({ length: config.options.total }, (_, index) => ({ index, state: 'waiting', status: 0, sentAt: null, elapsed: null, bytes: 0, exact: -1, loose: -1, error: '', scriptError: '' })) };
      runs.set(run.id, run);
      void play(run);
      return view(run);
    },
    'concurrent-stop': async id => { const run = runs.get(id); if (run) run.stop = true; return !!run; },
    'concurrent-item': async (id, index) => {
      const run = runs.get(id), { config } = run, response = run.answers[index];
      return { ...run.rows[index], logs: [], request: { method: config.request.method, url: ask(config, index).url, headers: { accept: '*/*' }, body: config.request.body || '' },
        response: response ? { headers: response.headers, body: response.body, bytes: response.bytes, bodyTruncated: false } : null };
    },
  };
}
