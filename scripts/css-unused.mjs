// Dead-selector scan: lists every selector in src/*.css that names a class or id no source file emits.
// A name counts as emitted if it appears as a word inside a string or template literal in src/ or
// shared/, or anywhere in the HTML pages. The scan is lenient (a false "used" is possible); a false
// "unused" needs a name built at runtime, so put those in SAFE. Run: node scripts/css-unused.mjs [--json]. Exits 1 when anything is unused.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import postcss from 'postcss';

const ROOT = new URL('..', import.meta.url).pathname;

// Class and id names that are built at runtime or come from a library, not written out in the source.
const SAFE = [/^leaflet-/, /^dd-/, /^flash$/, /^up$/, /^down$/, /^win$/, /^caps-off$/, /^station-/];

function files(dir, exts) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p, exts));
    else if (exts.some((e) => p.endsWith(e))) out.push(p);
  }
  return out;
}

const sources = [
  ...files(join(ROOT, 'src'), ['.ts']),
  ...files(join(ROOT, 'shared'), ['.ts']),
  join(ROOT, 'index.html'),
  join(ROOT, 'admin.html'),
];
const words = new Set();
const STRINGS = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
for (const f of sources) {
  const text = readFileSync(f, 'utf8');
  const parts = f.endsWith('.html') ? [text] : (text.match(STRINGS) ?? []);
  for (const part of parts) for (const w of part.match(/[A-Za-z_][\w-]*/g) ?? []) words.add(w);
}

const used = (name) => words.has(name) || SAFE.some((r) => r.test(name));

export function scan() {
  const unused = [];
  for (const f of files(join(ROOT, 'src'), ['.css'])) {
    postcss.parse(readFileSync(f, 'utf8')).walkRules((rule) => {
      if (rule.parent?.type === 'atrule' && /keyframes$/.test(rule.parent.name)) return;
      for (const sel of rule.selectors) {
        // Drop attribute selectors and :not()/:has() arguments' strings so [data-x="a.b"] is not read as a class.
        const bare = sel.replace(/\[[^\]]*\]/g, '');
        const names = (bare.match(/[.#][A-Za-z_][\w-]*/g) ?? []).map((n) => n.slice(1));
        const missing = names.filter((n) => !used(n));
        if (missing.length) unused.push({ file: relative(ROOT, f), line: rule.source.start.line, selector: sel, missing });
      }
    });
  }
  return unused;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const unused = scan();
  if (process.argv.includes('--json')) console.log(JSON.stringify(unused, null, 1));
  else for (const u of unused) console.log(`${u.file}:${u.line}  ${u.selector}  (${u.missing.join(', ')})`);
  console.log(`${unused.length} unused selector(s)`);
  process.exit(unused.length ? 1 : 0);
}
