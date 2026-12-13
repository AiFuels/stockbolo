// A small in-memory Firestore for the API unit tests: documents, collections, simple queries, batches,
// transactions, FieldValue.increment/delete and dotted update paths. It counts reads, writes and
// sequential round trips (operations that start while none is in flight begin a new round trip).
import type { Firestore } from '@google-cloud/firestore';

type Data = Record<string, unknown>;
const clone = <T>(v: T): T => structuredClone(v);
const isIncrement = (v: unknown): v is { operand: number } => !!v && typeof v === 'object' && v.constructor?.name === 'NumericIncrementTransform';
const isDelete = (v: unknown) => !!v && typeof v === 'object' && v.constructor?.name === 'DeleteTransform';
const isPlain = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

function applyField(target: Data, key: string, v: unknown, merge: boolean) {
  if (isDelete(v)) { delete target[key]; return; }
  if (isIncrement(v)) { target[key] = (Number(target[key]) || 0) + v.operand; return; }
  if (merge && isPlain(v)) {
    const inner = isPlain(target[key]) ? target[key] as Data : {};
    for (const [k, x] of Object.entries(v)) applyField(inner, k, x, true);
    target[key] = inner;
    return;
  }
  target[key] = isPlain(v) ? resolve(v) : clone(v);
}
// Plain values with any transforms resolved against nothing.
function resolve(v: Data): Data { const out: Data = {}; for (const [k, x] of Object.entries(v)) applyField(out, k, x, false); return out; }

export type Counts = { reads: number; writes: number; rounds: number; ops: string[] };

export function fakeFirestore() {
  const docs = new Map<string, Data>();
  const counts: Counts = { reads: 0, writes: 0, rounds: 0, ops: [] };
  let inFlight = 0;
  async function io<T>(label: string, fn: () => T): Promise<T> {
    if (inFlight === 0) counts.rounds++;
    inFlight++;
    counts.ops.push(label);
    await new Promise((r) => setImmediate(r));
    try { return fn(); } finally { inFlight--; }
  }
  let auto = 0;
  const newId = () => `id${(++auto).toString(36).padStart(4, '0')}`;

  class Snap {
    constructor(readonly ref: DocRef, private readonly d: Data | undefined) {}
    get id() { return this.ref.id; }
    get exists() { return this.d !== undefined; }
    data() { return this.d === undefined ? undefined : clone(this.d); }
    get(field: string) { return field.split('.').reduce<unknown>((o, k) => (isPlain(o) ? o[k] : undefined), this.d); }
  }
  class DocRef {
    constructor(readonly path: string) {}
    get id() { return this.path.split('/').pop() as string; }
    get parent() { return new ColRef(this.path.split('/').slice(0, -1).join('/')); }
    collection(name: string) { return new ColRef(`${this.path}/${name}`); }
    snap() { counts.reads++; return new Snap(this, docs.has(this.path) ? clone(docs.get(this.path)) : undefined); }
    get() { return io(`get ${this.path}`, () => this.snap()); }
    write(data: Data, mode: 'set' | 'merge' | 'update') {
      counts.writes++;
      if (mode === 'update' && !docs.has(this.path)) throw Object.assign(new Error(`NOT_FOUND: ${this.path}`), { code: 5 });
      const cur: Data = mode === 'set' ? {} : clone(docs.get(this.path) || {});
      for (const [k, v] of Object.entries(data)) {
        if (mode === 'update' && k.includes('.')) {
          const parts = k.split('.');
          let o = cur;
          for (const p of parts.slice(0, -1)) { if (!isPlain(o[p])) o[p] = {}; o = o[p] as Data; }
          applyField(o, parts[parts.length - 1] as string, v, false);
        } else applyField(cur, k, v, mode === 'merge');
      }
      docs.set(this.path, cur);
    }
    del() { counts.writes++; docs.delete(this.path); }
    set(data: Data, opts?: { merge?: boolean }) { return io(`set ${this.path}`, () => this.write(data, opts?.merge ? 'merge' : 'set')); }
    update(data: Data) { return io(`update ${this.path}`, () => this.write(data, 'update')); }
    delete() { return io(`delete ${this.path}`, () => this.del()); }
  }
  class Query {
    constructor(readonly path: string, readonly filters: [string, unknown][] = [], readonly order?: [string, 'asc' | 'desc'], readonly max?: number) {}
    where(f: string, _op: '==', v: unknown) { return new Query(this.path, [...this.filters, [f, v]], this.order, this.max); }
    orderBy(f: string, dir: 'asc' | 'desc' = 'asc') { return new Query(this.path, this.filters, [f, dir], this.max); }
    limit(n: number) { return new Query(this.path, this.filters, this.order, n); }
    run() {
      const depth = this.path.split('/').length + 1;
      let out = [...docs.keys()].filter((p) => p.startsWith(this.path + '/') && p.split('/').length === depth)
        .map((p) => new DocRef(p).snap()).filter((s) => this.filters.every(([f, v]) => s.get(f) === v));
      if (this.order) { const [f, dir] = this.order; out.sort((a, b) => (Number(a.get(f)) - Number(b.get(f))) * (dir === 'desc' ? -1 : 1)); }
      if (this.max !== undefined) out = out.slice(0, this.max);
      counts.reads += out.length ? 0 : 1; // an empty query still costs a read
      return { docs: out, empty: !out.length, size: out.length };
    }
    get() { return io(`query ${this.path}`, () => this.run()); }
  }
  class ColRef extends Query {
    get id() { return this.path.split('/').pop() as string; }
    doc(id?: string) { return new DocRef(`${this.path}/${id ?? newId()}`); }
    async add(data: Data) { const ref = this.doc(); await ref.set(data); return ref; }
  }
  type Op = () => void;
  class Batch {
    ops: Op[] = [];
    set(ref: DocRef, data: Data, opts?: { merge?: boolean }) { this.ops.push(() => ref.write(data, opts?.merge ? 'merge' : 'set')); return this; }
    update(ref: DocRef, data: Data) { this.ops.push(() => ref.write(data, 'update')); return this; }
    delete(ref: DocRef) { this.ops.push(() => ref.del()); return this; }
    commit() { return io('commit', () => { const snapshot = new Map(docs); try { for (const o of this.ops) o(); } catch (e) { docs.clear(); for (const [k, v] of snapshot) docs.set(k, v); throw e; } }); }
  }
  class Tx extends Batch {
    get(x: DocRef | Query) { return x instanceof DocRef ? x.get() : x.get(); }
    getAll(...refs: DocRef[]) { return io(`getAll ${refs.length}`, () => refs.map((r) => r.snap())); }
  }
  const db = {
    collection: (name: string) => new ColRef(name),
    batch: () => new Batch(),
    async runTransaction<T>(fn: (tx: Tx) => Promise<T>) { const tx = new Tx(); const out = await fn(tx); await tx.commit(); return out; },
  };
  return {
    db: db as unknown as Firestore, docs, counts,
    reset() { counts.reads = 0; counts.writes = 0; counts.rounds = 0; counts.ops = []; },
    doc: (path: string) => (docs.has(path) ? clone(docs.get(path)) : undefined) as Data | undefined,
    put: (path: string, data: Data) => { docs.set(path, clone(data)); },
  };
}
