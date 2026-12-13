// Continuous adaptive quality. Watches the cost of each rendered frame (CPU
// time of the frame body, plus GPU time where the timer-query extension
// exists) as a rolling p90, steps down one level at a time when frames run
// over budget, and back up after sustained headroom. The chosen level is
// remembered per device, so the next visit starts where this one settled.

export type Step = { ratio: number; shadows: boolean; lamps: boolean; fps: number };

/** Ordered from best to cheapest. Each step down drops one thing. */
export const steps: readonly Step[] = [
  { ratio: 1.7, shadows: true, lamps: true, fps: 60 },
  { ratio: 1.45, shadows: true, lamps: true, fps: 60 },
  { ratio: 1.2, shadows: false, lamps: true, fps: 60 },
  { ratio: 1, shadows: false, lamps: false, fps: 60 },
  { ratio: 1, shadows: false, lamps: false, fps: 30 },
];
export const lowest = steps.length - 1;

const WINDOW = 2000;
const OVER = .85; // of the frame budget
const UNDER = .45;
const DOWN_AFTER = 2; // windows over budget before stepping down
const UP_AFTER = 8; // windows with headroom before trying a step up
const GIVE_UP_MS = 1000 / 12;

const percentile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
};

/** Pure decision for one sampling window, exported for tests. */
export function decide(state: { level: number; over: number; under: number; patience: number; floor: number },
  sample: { cost: number; gap: number; missed: number }) {
  const budget = 1000 / steps[state.level].fps;
  const next = { ...state };
  let action: 'down' | 'up' | 'give-up' | 'stay' = 'stay';
  const overBudget = sample.cost > budget * OVER || sample.missed > .25;
  const headroom = sample.cost < budget * UNDER && sample.missed < .05;
  if (overBudget) {
    next.over++;
    next.under = 0;
    if (next.over >= DOWN_AFTER) {
      next.over = 0;
      if (state.level < lowest) {
        next.level++;
        action = 'down';
      } else if (sample.cost > GIVE_UP_MS || sample.gap > GIVE_UP_MS) {
        action = 'give-up';
      }
    }
  } else if (headroom) {
    next.under++;
    next.over = 0;
    if (next.under >= state.patience && state.level > state.floor) {
      next.under = 0;
      next.level--;
      // Each failed climb doubles the wait before the next attempt.
      next.patience = Math.min(state.patience * 2, 64);
      action = 'up';
    }
  } else {
    next.over = 0;
    next.under = 0;
  }
  return { state: next, action };
}

type Timer = { begin(): void; end(): void; poll(): number[] };

// EXT_disjoint_timer_query_webgl2: GPU time of each render call, when the browser exposes it.
function gpuTimer(gl: WebGLRenderingContext | WebGL2RenderingContext): Timer | undefined {
  if (!('createQuery' in gl)) return;
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  if (!ext) return;
  const free: WebGLQuery[] = [];
  const pending: WebGLQuery[] = [];
  let active: WebGLQuery | null = null;
  return {
    begin() {
      if (active || pending.length > 4) return;
      active = free.pop() ?? gl.createQuery();
      if (active) gl.beginQuery(ext.TIME_ELAPSED_EXT, active);
    },
    end() {
      if (!active) return;
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      pending.push(active);
      active = null;
    },
    poll() {
      const out: number[] = [];
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
      while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
        const query = pending.shift()!;
        if (!disjoint) out.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
        free.push(query);
      }
      return out;
    },
  };
}

export function governor(options: {
  gl: WebGLRenderingContext | WebGL2RenderingContext;
  storageKey: string;
  /** Level to use when nothing is stored for this device. */
  start: number;
  /** Best level this device class may climb to. */
  floor: number;
  apply: (step: Step, level: number) => void;
  giveUp: () => void;
}) {
  const read = () => { try { return Number(localStorage.getItem(options.storageKey) ?? NaN); } catch { return NaN; } };
  const stored = read();
  let state = {
    level: Math.min(lowest, Math.max(options.floor, Number.isInteger(stored) ? stored : options.start)),
    over: 0, under: 0, patience: UP_AFTER, floor: options.floor,
  };
  const timer = gpuTimer(options.gl);
  let cpu: number[] = [];
  let gpu: number[] = [];
  let gaps: number[] = [];
  let missed = 0;
  let windowStart = 0;
  let armed = false;
  const recent: number[] = [];
  let holdUntil = 0;
  options.apply(steps[state.level], state.level);

  function reset(now: number) {
    cpu = []; gpu = []; gaps = []; missed = 0;
    windowStart = now;
  }
  return {
    get level() { return state.level; },
    get step() { return steps[state.level]; },
    gpuTiming: !!timer,
    /** The last few GPU frame times in ms (debug and perf checks). */
    recent,
    /** Start judging. Call once shaders have compiled, so startup never counts. */
    arm() { armed = true; holdUntil = performance.now() + 500; reset(performance.now()); },
    /** Ignore frames for a while (venue switch, restock, resize). */
    hold(ms = 1200) { holdUntil = Math.max(holdUntil, performance.now() + ms); },
    begin() { if (armed) timer?.begin(); },
    end() { if (armed) timer?.end(); },
    /** One rendered frame: CPU cost of the frame body and the gap since the previous rendered frame. */
    sample(now: number, cpuMs: number, gapMs: number | undefined, expectedMs: number) {
      if (!armed) return;
      if (now < holdUntil) { reset(now); timer?.poll(); return; }
      cpu.push(cpuMs);
      if (gapMs !== undefined) {
        gaps.push(gapMs);
        if (gapMs > expectedMs * 1.6) missed++;
      }
      if (timer) {
        const times = timer.poll();
        gpu.push(...times);
        recent.push(...times);
        if (recent.length > 240) recent.splice(0, recent.length - 240);
      }
      if (now - windowStart < WINDOW || cpu.length < 20) return;
      const cost = Math.max(percentile(cpu, .9), gpu.length ? percentile(gpu, .9) : 0);
      const gap = gaps.length ? percentile(gaps, .9) : 0;
      const ratio = gaps.length ? missed / gaps.length : 0;
      reset(now);
      const result = decide(state, { cost, gap, missed: ratio });
      state = result.state;
      if (result.action === 'give-up') return options.giveUp();
      if (result.action === 'stay') return;
      try { localStorage.setItem(options.storageKey, String(state.level)); } catch { /* private browsing */ }
      options.apply(steps[state.level], state.level);
      holdUntil = now + 1500;
    },
  };
}
