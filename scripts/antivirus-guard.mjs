import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const IGNORE_DIRS = new Set(['node_modules', 'dist', '.git']);
const SCAN_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.jsx', '.tsx', '.json', '.html']);
const CONFIG_FILES = new Set([
  'tailwind.config.js',
  'tailwind.config.cjs',
  'tailwind.config.mjs',
  'postcss.config.js',
  'postcss.config.cjs',
  'vite.config.js',
  'vite.config.ts',
  'eslint.config.js',
]);
const BANNED_ROOT_FILES = ['init', 'init.js', 'init.cjs', 'init.mjs'];
const SELF_REL = path.normalize('scripts/antivirus-guard.mjs');

const IOC_PATTERNS = [
  { name: 'Known dropper variable (bx)', regex: /\bvar\s+bx\s*=\s*['"]-[0-9-]+['"]/ },
  { name: 'EtherHiding RPC endpoint', regex: /eth\.blockscout\.com|1rpc\.io\/eth|eth\.drpc\.org|ethereum-rpc\.publicnode\.com|eth-mainnet\.public\.blastapi\.io/i },
  { name: 'Whitespace-padded hidden payload', regex: /[ \t]{60,}\S/ },
  { name: 'Obfuscated single-line decoder', regex: /new\s+TextDecoder\s*\(\).*Uint8Array/ },
];

const findings = [];

function addFinding(file, line, reason) {
  findings.push({ file, line, reason });
}

function checkRootFiles() {
  for (const name of BANNED_ROOT_FILES) {
    const full = path.join(ROOT, name);
    if (fs.existsSync(full)) {
      addFinding(name, 1, `Banned dropper file "${name}" exists in repository root`);
    }
  }
}

function checkPackageJson() {
  const pkgPath = path.join(ROOT, 'package.json');
  if (!fs.existsSync(pkgPath)) return;
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const scripts = pkg.scripts || {};
    for (const [key, val] of Object.entries(scripts)) {
      if (typeof val === 'string' && /\bnode\s+init(\.(js|cjs|mjs))?\b/.test(val)) {
        addFinding('package.json', 1, `Script "${key}" executes "node init"`);
      }
    }
  } catch (err) {
    addFinding('package.json', 1, `Failed to parse package.json: ${err.message}`);
  }
}

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!IGNORE_DIRS.has(entry.name)) {
        walk(path.join(dir, entry.name));
      }
      continue;
    }
    const full = path.join(dir, entry.name);
    const rel = path.relative(ROOT, full);
    if (path.normalize(rel) === SELF_REL) continue;

    const ext = path.extname(entry.name).toLowerCase();
    if (!SCAN_EXTS.has(ext)) continue;

    const content = fs.readFileSync(full, 'utf8');
    const lines = content.split(/\r?\n/);

    if (CONFIG_FILES.has(entry.name) && /createRequire\s*\(\s*import\.meta\.url\s*\)/.test(content)) {
      addFinding(rel, 1, 'Suspicious createRequire(import.meta.url) injected into config file');
    }

    lines.forEach((lineText, idx) => {
      const lineNum = idx + 1;
      for (const { name, regex } of IOC_PATTERNS) {
        if (regex.test(lineText)) {
          addFinding(rel, lineNum, name);
        }
      }
      if (lineText.length > 2000 && ext !== '.json') {
        addFinding(rel, lineNum, `Abnormally long single line (${lineText.length} chars) — possible obfuscated payload`);
      }
    });
  }
}

checkRootFiles();
checkPackageJson();
walk(ROOT);

if (findings.length > 0) {
  console.error('\n[ANTIVIRUS GUARD] BLOCKED: Malicious or suspicious payload detected!\n');
  for (const f of findings) {
    console.error(`  - ${f.file}:${f.line} -> ${f.reason}`);
  }
  console.error('\nRemove the malicious code/file before running, committing, or pushing.\n');
  process.exit(1);
}

console.log('[ANTIVIRUS GUARD] Clean: no injected payloads or suspicious scripts found.');
