'use strict';
// Verifies the SportSpace 0.30 public release against its release-manifest.json.
// Two modes, chosen automatically:
//   project     tools/ sits in the project; the release is release/github-pages-v030 and the result
//               is written to review/v030/release-verification.json.
//   standalone  tools/ sits inside the published package (release-manifest.json one level up), e.g. a
//               clone or ZIP of https://github.com/3esign/sportspace-pilot. Nothing is written into
//               the package; pass --out=FILE to save the JSON result. --private is not available.
// Every run also checks display fidelity with the shipped tools/display-fidelity-v030.cjs: the drawn
// routes and the planning counts on the page against the published routing result (package files only).
//   --live        download every allowlisted file from the public site and compare SHA-256.
//   --regenerate  public tier: rebuild research data in a temporary copy of the release and of the
//                 archived scientific package (research/SportSpace_ICSIE_2026_submission.zip) and
//                 compare bytes with the published / archived files.
//   --private     also run the two steps that need the private OSM inputs of this project (planning
//                 audit v027, display data v021): three files, three comparisons; inputs only read.
//   --work=DIR    parent for the temporary directory (default: OS temp); --keep leaves it in place.
//   --out=FILE    also write the full JSON result to FILE.
// Node 18+ standard library only (fetch for --live); no npm packages.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), os = require('node:os'), zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..'), standalone = fs.existsSync(path.join(ROOT, 'release-manifest.json'));
const REL = standalone ? ROOT : path.join(ROOT, 'release/github-pages-v030');
const args = process.argv.slice(2), live = args.includes('--live'), priv = args.includes('--private');
const outArg = (args.find(a => a.startsWith('--out=')) || '').slice(6);
if (standalone && priv) { console.error('--private needs the private OSM inputs of the project; run it from the project repository.'); process.exit(2); }
const regen = priv || args.includes('--regenerate'), keep = args.includes('--keep');
const workParent = path.resolve((args.find(a => a.startsWith('--work=')) || '').slice(7) || os.tmpdir());
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const manifest = JSON.parse(fs.readFileSync(path.join(REL, 'release-manifest.json'), 'utf8'));
const base = (manifest.public_url || 'https://3esign.github.io/sportspace-pilot/').replace(/\/?$/, '/');
const ZIP = 'research/SportSpace_ICSIE_2026_submission.zip', ZIP_ROOT = 'SportSpace_ICSIE_2026_submission';

// Minimal ZIP reader (stored/deflate, no zip64); refuses absolute or parent-relative entry names.
function unzip(buf, dest) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw Error('zip: end of central directory not found');
  const names = [];
  for (let i = 0, p = buf.readUInt32LE(eocd + 16), n = buf.readUInt16LE(eocd + 10); i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw Error('zip: bad central header');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), lho = buf.readUInt32LE(p + 42), name = buf.toString('utf8', p + 46, p + 46 + nl);
    p += 46 + nl + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    if (name.endsWith('/')) continue;
    if (path.isAbsolute(name) || name.includes('\\') || name.split('/').some(s => s === '..' || s === '')) throw Error('zip: unsafe entry ' + name);
    if (buf.readUInt32LE(lho) !== 0x04034b50) throw Error('zip: bad local header ' + name);
    const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28), raw = buf.subarray(start, start + csize);
    const data = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw) : null;
    if (!data) throw Error('zip: unsupported method ' + method + ' for ' + name);
    if (data.length !== usize) throw Error('zip: size mismatch ' + name);
    const out = path.join(dest, ...name.split('/'));
    fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, data); names.push(name);
  }
  return names;
}

// Display fidelity: runs the package's own tools/display-fidelity-v030.cjs on the package files.
function fidelity() {
  const script = path.join(REL, 'tools/display-fidelity-v030.cjs');
  if (!fs.existsSync(script)) return { ok: false, error: 'tools/display-fidelity-v030.cjs missing from the release' };
  const r = spawnSync(process.execPath, [script, '--site=' + REL], { encoding: 'utf8', maxBuffer: 64 << 20 });
  try { const o = JSON.parse(r.stdout); delete o.site; return { exit_code: r.status, ...o, ok: o.ok === true && r.status === 0 }; }
  catch { return { ok: false, exit_code: r.status, error: String(r.stderr || r.error || 'no output').slice(-400) }; }
}

// Runs a project/archived Node script with a clean SPORTSPACE_* environment.
function run(script, cwd, extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('SPORTSPACE_')));
  const t = Date.now(), r = spawnSync(process.execPath, [script], { cwd, env: { ...env, ...extra }, encoding: 'utf8', maxBuffer: 256 << 20 });
  if (r.status !== 0) throw Error(path.basename(script) + ' rc=' + r.status + ': ' + String(r.stderr || r.error || '').slice(-400));
  return { script: path.basename(script), seconds: +((Date.now() - t) / 1000).toFixed(1) };
}

// Byte comparison. `mask` names one JSON timestamp field: its regenerated value is replaced by the
// reference value before hashing, and both values are reported. Everything else must match exactly.
function compare(check, gotFile, ref, mask) {
  const res = { check, file: gotFile.label };
  try {
    let got = fs.readFileSync(gotFile.path);
    if (mask) {
      const re = new RegExp('("' + mask + '"\\s*:\\s*")([^"]*)"'), g = got.toString('utf8').match(re), r = ref.buf.toString('utf8').match(re);
      if (!g || !r) throw Error('timestamp field ' + mask + ' not found');
      got = Buffer.from(got.toString('utf8').replace(re, (_, pre) => pre + r[2] + '"'), 'utf8');
      res.masked = { field: mask, reference: r[2], regenerated: g[2] };
    }
    res.reference = ref.label; res.sha256_reference = ref.sha || sha(ref.buf); res.sha256_regenerated = sha(got);
    res.identical = res.sha256_regenerated === res.sha256_reference;
  } catch (e) { res.identical = false; res.problem = String(e.message || e); }
  return res;
}

function regenerate() {
  const work = fs.mkdtempSync(path.join(workParent, 'sportspace-regen-'));
  const relRef = f => ({ label: 'release:' + f, sha: manifest.hashes[f], buf: fs.readFileSync(path.join(REL, f)) });
  const pub = { checks: [], runs: [] }, out = { node: process.version, work_dir: work, public: pub };
  try {
    // 1. Displayed research dataset from the three v0.25 outputs shipped in the release (REPRODUCE.md).
    const relCopy = path.join(work, 'release');
    for (const f of [...manifest.allowlist, 'release-manifest.json']) { const d = path.join(relCopy, f); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.copyFileSync(path.join(REL, f), d); }
    const shown = ['data/research-data.js', 'research/results.json'];
    shown.forEach(f => fs.rmSync(path.join(relCopy, f)));
    pub.runs.push(run(path.join(relCopy, 'tools/research-site-data-v030.cjs'), relCopy));
    for (const f of shown) pub.checks.push(compare('research presentation', { label: f, path: path.join(relCopy, f) }, relRef(f)));

    // 2. Archived scientific package: integrity of its own FILE_MANIFEST.sha256.
    const arc = path.join(work, 'archive'), A = path.join(arc, ZIP_ROOT);
    const entries = unzip(fs.readFileSync(path.join(REL, ZIP)), arc);
    const fm = fs.readFileSync(path.join(A, 'FILE_MANIFEST.sha256'), 'utf8').split(/\r?\n/).filter(Boolean).map(l => l.match(/^([0-9a-f]{64})\s+\*?(.+)$/));
    const fmBad = fm.filter(m => !m || !fs.existsSync(path.join(A, m[2])) || sha(fs.readFileSync(path.join(A, m[2]))) !== m[1]).map(m => m ? m[2] : 'unparsed line');
    pub.archive = { entries: entries.length, file_manifest_entries: fm.length, file_manifest_failures: fmBad };
    const arcRef = {}, keepRef = p => { arcRef[p] = { label: 'archive:' + p, buf: fs.readFileSync(path.join(A, p)) }; };
    const V25 = 'data/processed/science/v025';
    for (const f of fs.readdirSync(path.join(A, V25))) keepRef(V25 + '/' + f);
    keepRef('data/processed/environment/environment-v023.json'); keepRef('data/processed/science/v027/planning-network-audit.json');

    // 3. Environmental analysis from raw CAMS / WorldCover inputs (flat v0.24 software layout in the archive).
    const S = path.join(A, 'software/site-v024');
    fs.rmSync(path.join(S, 'data/environment-data.js'));
    pub.runs.push(run(path.join(S, 'tools/environment-build-v023.cjs'), S));
    pub.checks.push(compare('environment analysis', { label: 'archive:software/site-v024/data/processed/environment/environment-v023.json', path: path.join(S, 'data/processed/environment/environment-v023.json') }, arcRef['data/processed/environment/environment-v023.json'], 'generated'));
    pub.checks.push(compare('environment display data', { label: 'archive:software/site-v024/data/environment-data.js', path: path.join(S, 'data/environment-data.js') }, relRef('data/environment-data.js'), 'generated'));

    // 4. Scientific outputs v0.25: clear the output folder, then run in the recorded order.
    for (const f of fs.readdirSync(path.join(A, V25))) fs.rmSync(path.join(A, V25, f));
    pub.runs.push(run(path.join(A, 'tools/science-v025.cjs'), A), run(path.join(A, 'tools/precision-sensitivity-v025.cjs'), A));
    for (const p of Object.keys(arcRef).filter(p => p.startsWith(V25 + '/')).sort())
      pub.checks.push(compare('science v0.25', { label: 'regenerated:' + p, path: path.join(A, p) }, arcRef[p], p.endsWith('/manifest.json') ? 'generated_utc' : null));
    // 5. Link: the science outputs shipped in the release are the regenerated ones.
    for (const f of manifest.allowlist.filter(f => f.startsWith(V25 + '/')))
      pub.checks.push(compare('release input = regenerated science', { label: 'regenerated:' + f, path: path.join(A, f) }, relRef(f)));
    pub.ok = pub.checks.every(c => c.identical) && fmBad.length === 0;

    if (priv) {
      const pv = out.private = { inputs: 'private project inputs (raw OSM snapshot, routing graph, OSM context); read only, not in the public package', checks: [], runs: [] };
      const pdir = path.join(work, 'private'); fs.mkdirSync(pdir);
      const before = sha(fs.readFileSync(path.join(ROOT, 'site/data/display-data.js')));
      pv.runs.push(run(path.join(ROOT, 'tools/planning-audit-v027.cjs'), ROOT, { SPORTSPACE_ROOT: ROOT, SPORTSPACE_AUDIT_OUT: path.join(pdir, 'audit') }));
      pv.checks.push(compare('planning network audit v0.27', { label: 'regenerated:planning-network-audit.json', path: path.join(pdir, 'audit/planning-network-audit.json') }, arcRef['data/processed/science/v027/planning-network-audit.json']));
      pv.runs.push(run(path.join(ROOT, 'tools/site-display-build-v021.cjs'), ROOT, { SPORTSPACE_ROOT: ROOT, SPORTSPACE_OUT: path.join(pdir, 'display') }));
      pv.checks.push(compare('display routes and context', { label: 'regenerated:display-data.js', path: path.join(pdir, 'display/display-data.js') }, relRef('data/display-data.js'), 'generated_at'));
      pv.checks.push(compare('display manifest', { label: 'regenerated:display-manifest.json', path: path.join(pdir, 'display/display-manifest.json') }, relRef('data/display-manifest.json')));
      pv.max_route_distance_difference_m = JSON.parse(fs.readFileSync(path.join(pdir, 'display/display-manifest.json'), 'utf8')).max_distance_difference_m;
      pv.project_display_data_unchanged = sha(fs.readFileSync(path.join(ROOT, 'site/data/display-data.js'))) === before;
      pv.ok = pv.checks.every(c => c.identical) && pv.project_display_data_unchanged;
    }
    out.not_covered = [
      'site/data/sportspace-data.js (method_run_002, OSM routing of 240 pairs) is an input to every step and is identified by SHA-256 only',
      'acquisition of raw sources (OSM, CAMS, ERA5, WorldCover) is not repeated; their recorded hashes are trusted',
      ...(priv ? [] : ['planning audit v0.27 and display data v0.21 need private OSM inputs (run with --private in the project)'])];
  } catch (e) { out.error = String(e.message || e); }
  out.ok = !out.error && pub.ok === true && (!priv || out.private?.ok === true);
  out.checks = pub.checks.length + (out.private?.checks.length || 0);
  out.identical = pub.checks.filter(c => c.identical).length + (out.private?.checks.filter(c => c.identical).length || 0);
  out.masked_timestamp_fields = [...pub.checks, ...(out.private?.checks || [])].filter(c => c.masked).map(c => c.file + '#' + c.masked.field);
  if (!keep) { fs.rmSync(work, { recursive: true, force: true }); out.work_dir_removed = true; }
  return out;
}

(async () => {
  const local = { ok: 0, bad: [] };
  for (const f of manifest.allowlist) {
    const p = path.join(REL, f);
    if (!fs.existsSync(p)) { local.bad.push({ file: f, problem: 'missing' }); continue; }
    if (sha(fs.readFileSync(p)) === manifest.hashes[f]) local.ok++; else local.bad.push({ file: f, problem: 'hash' });
  }
  const extra = [];
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name), r = path.relative(REL, p).split(path.sep).join('/'); if (e.isDirectory()) { if (e.name !== '.git') walk(p); } else if (r !== 'release-manifest.json' && !manifest.allowlist.includes(r)) extra.push(r); } })(REL);
  const out = { schema: 'sportspace-release-verification/v0.30', mode: standalone ? 'standalone' : 'project', checked_at: new Date().toISOString(), manifest_generated_at: manifest.generated_at, manifest_sha256: sha(fs.readFileSync(path.join(REL, 'release-manifest.json'))), files: manifest.allowlist.length, local_ok: local.ok, local_failures: local.bad, files_outside_allowlist: extra };
  // Fidelity only makes sense on a release whose local bytes match the manifest.
  out.display_fidelity = local.bad.length ? { ok: false, error: 'local release does not match manifest; fidelity check skipped' } : fidelity();
  if (live) {
    const res = { ok: 0, bad: [] };
    const targets = [...manifest.allowlist.map(f => [f, manifest.hashes[f]]), ['release-manifest.json', out.manifest_sha256]];
    for (const [f, want] of targets) {
      try {
        const r = await fetch(base + f.split('/').map(encodeURIComponent).join('/'), { headers: { 'user-agent': 'sportspace-release-check', 'cache-control': 'no-cache' } });
        if (!r.ok) { res.bad.push({ file: f, problem: 'HTTP ' + r.status }); continue; }
        const got = sha(Buffer.from(await r.arrayBuffer()));
        if (got === want) res.ok++; else res.bad.push({ file: f, problem: 'hash', got });
      } catch (e) { res.bad.push({ file: f, problem: String(e.message || e) }); }
    }
    Object.assign(out, { public_url: base, live_checked: targets.length, live_ok: res.ok, live_failures: res.bad, published: res.bad.length === 0 });
  }
  // Regeneration only makes sense on a release whose local bytes match the manifest.
  if (regen) out.regeneration = local.bad.length ? { ok: false, error: 'local release does not match manifest; regeneration skipped' } : regenerate();
  out.ok = local.bad.length === 0 && extra.length === 0 && out.display_fidelity.ok && (!live || out.live_failures.length === 0) && (!regen || out.regeneration.ok);
  if (local.bad.some(b => b.problem === 'hash')) out.hint = 'Hash differences in text files usually mean line-ending conversion (git core.autocrlf). The package ships .gitattributes "* -text"; re-clone with: git clone -c core.autocrlf=false, or use the GitHub ZIP download.';
  const json = JSON.stringify(out, null, 2) + '\n';
  if (!standalone) { fs.mkdirSync(path.join(ROOT, 'review/v030'), { recursive: true }); fs.writeFileSync(path.join(ROOT, 'review/v030/release-verification.json'), json); }
  if (outArg) fs.writeFileSync(path.resolve(outArg), json);
  const g = out.regeneration, failed = g ? [...(g.public?.checks || []), ...(g.private?.checks || [])].filter(c => !c.identical) : [];
  console.log(JSON.stringify({ ok: out.ok, mode: out.mode, files: out.files, local_ok: out.local_ok, display_fidelity: { ok: out.display_fidelity.ok, routes: out.display_fidelity.routes, max_route_difference_m: out.display_fidelity.max_route_difference_m, planning_combinations: out.display_fidelity.planning_combinations, failed: out.display_fidelity.failed, error: out.display_fidelity.error }, live_ok: out.live_ok, live_checked: out.live_checked, regeneration: g && { ok: g.ok, identical: g.identical, checks: g.checks, masked: g.masked_timestamp_fields, error: g.error }, failures: [...local.bad, ...extra, ...(out.display_fidelity.ok ? [] : [{ display_fidelity: out.display_fidelity.error || out.display_fidelity.failed }]), ...(out.live_failures || []), ...failed].slice(0, 10) }));
  process.exit(out.ok ? 0 : 1);
})();
