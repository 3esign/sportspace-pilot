'use strict';
// Display fidelity of the SportSpace 0.30 site: do the drawn routes, the headline numbers and the
// planning counts shown on screen follow from the published routing result
// (data/sportspace-data.js, method_run_002)?
// Reads only the site files of a package; writes nothing. Node 18+ standard library only.
//   node tools/display-fidelity-v030.cjs [--site=DIR] [--out=FILE]
// DIR defaults to the package root when this script sits inside the published package
// (release-manifest.json one level up), otherwise to site/ of the project repository.
// Checks are the public parts of tools/site-validate-v021.cjs and tests/planning-v022.test.cjs:
//   1. route geometry: every routed pair has a drawn route, unrouted pairs have none, and the length
//      of each drawn route (polyline plus the two snap segments) is within 3 m of the stored
//      network_distance_m; the largest difference is reported. The derived summaries the page shows
//      (nearest destination per origin by air and by network, hence the headline 'nearest changes'
//      finding, pair counts, distance and time statistics) must equal the 240-row matrix;
//   2. planning counts: planning.js (the code the page runs) against an independent enumeration of
//      the matrix for every activity, 6 time thresholds and every single-destination exclusion,
//      plus edge cases (inclusive threshold, no fake zero, unknown graph distance kept distinct);
//   3. display integrity: building heights, browser assets present, script syntax, licence files,
//      no private paths or personal OSM tags in the loaded assets, compressed size budget.
// Not covered: the base map (roads, surfaces other than building heights) is context, not a result,
// and is not compared with anything; whether network_distance_m itself is right (OSM routing needs
// the private inputs of the project; see REPRODUCE.md); rendering in a browser.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), zlib = require('node:zlib'), crypto = require('node:crypto');
const args = process.argv.slice(2), opt = k => (args.find(a => a.startsWith('--' + k + '=')) || '').slice(k.length + 3);
const HERE = path.resolve(__dirname, '..'), inPackage = fs.existsSync(path.join(HERE, 'release-manifest.json'));
const ROUTE_TOLERANCE_M = 3, THRESHOLDS = [5, 10, 15, 20, 30, 45], ACTIVITIES = ['all', 'playground', 'pitch', 'sports_centre'];

function check(siteDir) {
  const SITE = path.resolve(siteDir), checks = [], fail = [];
  const ok = (name, cond, detail) => { checks.push({ check: name, ok: !!cond, ...(detail === undefined ? {} : { detail }) }); if (!cond) fail.push(name); };
  const sandbox = { window: {} };
  for (const n of ['sportspace-data.js', 'display-data.js']) vm.runInNewContext(fs.readFileSync(path.join(SITE, 'data', n), 'utf8'), sandbox, { filename: n });
  const data = sandbox.window.SPORTSPACE_DATA, display = sandbox.window.SPORTSPACE_DISPLAY;

  // Inputs the display claims to show.
  ok('method run', data.run.run_id === 'method_run_002' && display.run_id === data.run.run_id, data.run.run_id);
  ok('20 origins, 12 candidates, 240 pairs', data.run.counts.origins === 20 && data.origins.features.length === 20 && data.candidates.features.length === 12 && data.run.rows.length === 240);
  ok('2 candidates with documented public access, none field-verified',
    data.candidates.features.filter(f => f.properties.access_model === 'public_documented').length === 2 && data.candidates.features.every(f => !f.properties.field_verified));

  // 1. Route geometry against the stored network distance.
  const rad = Math.PI / 180, R = 6371008.8;
  const meters = (a, b) => { const q = Math.sin((b[1] - a[1]) * rad / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin((b[0] - a[0]) * rad / 2) ** 2; return R * 2 * Math.atan2(Math.sqrt(q), Math.sqrt(1 - q)); };
  let routed = 0, drawn = 0, over = 0, maxDiff = 0, worst = null, mismatched = [], short = 0;
  const unrouted = [];
  for (const r of data.run.rows) {
    const g = display.routes[r.origin_id]?.[r.feature_id], isRouted = r.route_status === 'routed';
    if (isRouted) routed++; else unrouted.push(r.origin_id + '>' + r.feature_id);
    if (!!g !== isRouted) { mismatched.push(r.origin_id + '>' + r.feature_id); continue; }
    if (!g) continue;
    drawn++; if (!(g.p.length >= 2)) { short++; continue; }
    let len = g.snap[0] + g.snap[1];
    for (let i = 1; i < g.p.length; i++) len += meters(g.p[i - 1], g.p[i]);
    const d = Math.abs(len - r.network_distance_m);
    if (!(d < ROUTE_TOLERANCE_M)) over++;
    if (d > maxDiff) { maxDiff = d; worst = { pair: r.origin_id + '>' + r.feature_id, network_distance_m: r.network_distance_m, drawn_length_m: +len.toFixed(3) }; }
  }
  const unroutedOrigins = [...new Set(unrouted.map(p => p.split('>')[0]))];
  ok('routed pairs have a drawn route, unrouted pairs none', mismatched.length === 0 && short === 0, { routed, drawn, unrouted: unrouted.length, unrouted_origins: unroutedOrigins, mismatched });
  ok('drawn route length within ' + ROUTE_TOLERANCE_M + ' m of network_distance_m', over === 0 && drawn === 228, { routes: drawn, over_tolerance: over, max_difference_m: +maxDiff.toFixed(3), worst });

  // 1b. Derived summaries shown on the page (headline finding, counts, statistics) against the matrix.
  const argmin = (rows, k) => rows.filter(r => r[k] !== null && r[k] !== undefined).reduce((a, r) => !a || r[k] < a[k] ? r : a, null);
  const nb = data.run.nearest_by_origin || [], nbBad = [];
  for (const f of data.origins.features) {
    const id = f.properties.origin_id, n = nb.find(x => x.origin_id === id), rows = data.run.rows.filter(r => r.origin_id === id);
    const air = argmin(rows, 'air_distance_m'), net = argmin(rows, 'network_distance_m');
    const same = (a, b, keys) => !!a === !!b && (!a || keys.every(k => a[k] === b[k]));
    if (!n || !same(air, n.nearest_air, ['feature_id', 'air_distance_m']) || !same(net, n.nearest_network, ['feature_id', 'network_distance_m', 'travel_time_min'])) nbBad.push(id);
  }
  const routable = nb.filter(r => r.nearest_network), changed = routable.filter(r => r.nearest_air.feature_id !== r.nearest_network.feature_id);
  ok('nearest destination per origin (air and network) equals the matrix', nb.length === 20 && nbBad.length === 0, { origins: nb.length, mismatched: nbBad, headline_changed_nearest: changed.length + '/' + routable.length, origins_without_network_result: nb.length - routable.length });
  const dist = data.run.rows.map(r => r.network_distance_m).filter(v => v !== null).sort((a, b) => a - b), time = data.run.rows.map(r => r.travel_time_min).filter(Number.isFinite);
  const c = data.run.counts, st = data.run.descriptive_statistics, pct = p => dist[Math.min(dist.length - 1, Math.floor((dist.length - 1) * p))]; // lower nearest rank, as in the method run
  ok('counts and statistics equal the matrix', c.candidate_pairs === data.run.rows.length && c.routed_pairs === data.run.rows.filter(r => r.route_status === 'routed').length && c.snap_or_unrouted_pairs === data.run.rows.length - c.routed_pairs
    && st.network_distance_m_min === dist[0] && st.network_distance_m_max === dist[dist.length - 1] && st.network_distance_m_median === pct(0.5) && st.network_distance_m_p90 === pct(0.9) && st.travel_time_min_min === Math.min(...time) && st.travel_time_min_max === Math.max(...time),
    { routed_pairs: c.routed_pairs, network_distance_m_min_median_p90_max: [dist[0], pct(0.5), pct(0.9), dist[dist.length - 1]], percentile: 'lower nearest rank, floor((n-1)p)', travel_time_min: [Math.min(...time), Math.max(...time)] });

  // 2. Planning counts: the page's own evaluate() against an independent enumeration.
  const planningFile = path.join(SITE, 'planning.js');
  const evaluate = (() => { const m = { exports: {} }; vm.runInNewContext(fs.readFileSync(planningFile, 'utf8'), { module: m, window: {} }, { filename: 'planning.js' }); return m.exports.evaluate; })();
  let combos = 0, comboFail = [];
  for (const activity of ACTIVITIES) for (const minutes of THRESHOLDS) {
    const ids = data.candidates.features.filter(f => activity === 'all' || f.properties.activity_class === activity).map(f => f.properties.feature_id);
    for (const excluded of ['', ...ids]) {
      combos++;
      const res = evaluate(data, { activity, minutes, excluded }); let baseline = 0, scenario = 0, lost = 0;
      for (const f of data.origins.features) {
        let before = 0, after = 0;
        for (const r of data.run.rows) {
          if (r.origin_id !== f.properties.origin_id || !ids.includes(r.feature_id) || r.network_distance_m === null || !Number.isFinite(r.travel_time_min) || r.travel_time_min > minutes) continue;
          before++; if (r.feature_id !== excluded) after++;
        }
        baseline += before > 0; scenario += after > 0; lost += before > 0 && after === 0;
      }
      if (res.baseline !== baseline || res.scenario !== scenario || res.lost !== lost || res.scenario > res.baseline || res.origins.length !== 20) comboFail.push({ activity, minutes, excluded, page: [res.baseline, res.scenario, res.lost], independent: [baseline, scenario, lost] });
    }
  }
  ok('planning counts equal independent matrix enumeration', comboFail.length === 0, { combinations: combos, activities: ACTIVITIES.length, thresholds: THRESHOLDS, failures: comboFail.slice(0, 5) });
  const fx = { candidates: { features: [{ properties: { feature_id: 'a', activity_class: 'pitch' } }] }, origins: { features: [{ properties: { origin_id: 'edge' } }, { properties: { origin_id: 'unknown' } }] }, run: { rows: [{ origin_id: 'edge', feature_id: 'a', network_distance_m: 1080, travel_time_min: 15 }, { origin_id: 'unknown', feature_id: 'a', network_distance_m: null, travel_time_min: null }] } };
  const throws = f => { try { f(); return false; } catch { return true; } };
  const ex = evaluate(fx, { excluded: 'a' });
  ok('edge cases: inclusive threshold, no fake zero, unknown distance kept distinct, invalid threshold refused',
    evaluate(fx, { minutes: 15 }).baseline === 1 && evaluate(fx, { minutes: 14.999 }).baseline === 0 && ex.scenario === 0 && ex.lost === 1 && ex.unrouted === 1 && ex.origins[0].scenarioMinutes === null && ex.origins[1].baselineMinutes === null && throws(() => evaluate(fx, { minutes: NaN })) && throws(() => evaluate(fx, { minutes: -1 })));

  // 3. Display integrity.
  const buildings = display.surfaces.filter(s => s.k === 'building');
  ok('building heights: unknown drawn flat, known 0-200 m', display.surfaces.every(s => s.k !== 'building' || (s.h_basis === 'unknown_flat' ? s.h === 0 : s.h > 0 && s.h < 200)) && buildings.filter(s => s.h > 0).length === 981, { buildings: buildings.length, with_height: 981 });
  const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8'), assets = [...html.matchAll(/(?:src|href)="([^"#]+\.(?:js|css))"/g)].map(m => m[1]);
  const missing = assets.filter(f => !fs.existsSync(path.join(SITE, f)));
  ok('browser assets present', missing.length === 0, { assets: assets.length, missing });
  let syntax = null; try { for (const f of ['app.js', 'scene3d.js', 'planning.js']) new vm.Script(fs.readFileSync(path.join(SITE, f), 'utf8'), { filename: f }); } catch (e) { syntax = String(e.message); }
  ok('scripts parse', !syntax, syntax || undefined);
  const lic = ['LICENSE', 'DATA-LICENSE.md', 'NOTICE.md', 'data/manifest.json', 'data/display-manifest.json'].filter(n => !fs.existsSync(path.join(SITE, n)));
  ok('licence and manifest files present', lic.length === 0, lic.length ? { missing: lic } : undefined);
  let bytes = 0, gzip = 0; const leaks = [];
  for (const f of ['index.html', ...assets.filter(f => !missing.includes(f))]) {
    const b = fs.readFileSync(path.join(SITE, f));
    if (/[CD]:[\\/]Svemir|data[\\/]secrets\.json|contact:email|contact:phone|addr:housenumber/i.test(b.toString('utf8'))) leaks.push(f);
    bytes += b.length; gzip += zlib.gzipSync(b).length;
  }
  ok('no private paths or personal OSM tags in loaded assets', leaks.length === 0, leaks.length ? { files: leaks } : undefined);
  ok('compressed initial assets under 3 MiB', gzip < 3 * 1024 * 1024, { bytes, gzip_bytes: gzip });

  return {
    schema: 'sportspace-display-fidelity/v0.30', ok: fail.length === 0, site: SITE, node: process.version,
    data_sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(SITE, 'data/sportspace-data.js'))).digest('hex'),
    display_sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(SITE, 'data/display-data.js'))).digest('hex'),
    routes: drawn, unrouted_pairs: unrouted.length, max_route_difference_m: +maxDiff.toFixed(3), route_tolerance_m: ROUTE_TOLERANCE_M,
    planning_combinations: combos, failed: fail, checks,
    not_covered: ['correctness of network_distance_m itself (OSM routing of the 240 pairs needs the private project inputs)', 'rendering in a browser (pixels, layout, interaction)'],
  };
}

module.exports = { check };
if (require.main === module) {
  const site = opt('site') || (inPackage ? HERE : path.join(HERE, 'site'));
  let out;
  try { out = check(site); } catch (e) { out = { schema: 'sportspace-display-fidelity/v0.30', ok: false, site: path.resolve(site), error: String(e.message || e) }; }
  const json = JSON.stringify(out, null, 2) + '\n';
  if (opt('out')) fs.writeFileSync(path.resolve(opt('out')), json);
  console.log(json.trimEnd());
  process.exit(out.ok ? 0 : 1);
}
