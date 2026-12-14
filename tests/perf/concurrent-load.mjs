import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const url = new URL(process.env.TRUSTGUARD_WEB_URL ?? 'http://127.0.0.1:3100');
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !['http:', 'https:'].includes(url.protocol)) {
  throw new Error('Use a local TrustGuard test site');
}
const BASE = url.origin;
const smoke = process.argv.includes('--smoke');
const CONCURRENCY_LEVELS = smoke ? [1, 2] : [1, 5, 10, 20];
const sessions = [];

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

async function session(data, cookie) {
  return fetch(BASE + '/api/bff/session', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/json', origin: BASE, ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(data),
  });
}

async function actorCookie(actorName) {
  const res = await session({ intent: 'login', actorName });
  const cookie = res.headers.get('set-cookie')?.split(';')[0];
  if (cookie) sessions.push(cookie);
  if (!res.ok || !cookie || (await res.json()).actor?.name !== actorName) throw new Error('Test login failed');
  return cookie;
}

async function runStage(targetUrl, concurrency, totalRequests, cookie, valid) {
  const latencies = [];
  let ok = 0;
  let rateLimited429 = 0;
  let failed = 0;
  let nextIdx = 0;
  const stageStart = performance.now();

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= totalRequests) return;
      const t0 = performance.now();
      try {
        const res = await fetch(targetUrl, { headers: { cookie }, redirect:'error', signal:AbortSignal.timeout(15000) });
        const data = await res.json().catch(() => null);
        const elapsed = performance.now() - t0;
        latencies.push(elapsed);
        if (res.status === 200 && data && valid(data)) ok++;
        else if (res.status === 429) rateLimited429++;
        else failed++;
      } catch {
        latencies.push(performance.now() - t0);
        failed++;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const totalSec = Math.max(0.001, (performance.now() - stageStart) / 1000);
  latencies.sort((a, b) => a - b);
  const avg = latencies.reduce((s, v) => s + v, 0) / Math.max(1, latencies.length);

  return {
    concurrency,
    totalRequests,
    ok,
    rateLimited429,
    failed,
    errorRate: Number(((failed + rateLimited429) / totalRequests).toFixed(4)),
    rps: Number((totalRequests / totalSec).toFixed(2)),
    avgMs: Number(avg.toFixed(2)),
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    p99Ms: percentile(latencies, 99),
  };
}

async function main() {
  const cellCookie = await actorCookie('cell-manufacturer');
  const packCookie = await actorCookie('pack-operator');
  const recycleCookie = await actorCookie('recycle-custodian');
  const assetsRes = await fetch(BASE + '/api/bff/assets', {
    headers: { cookie: packCookie }, redirect:'error', signal:AbortSignal.timeout(15000),
  });
  if (!assetsRes.ok) throw new Error('Test catalog unavailable');
  const sampleCode = (await assetsRes.json()).assets?.find(a => a.type === 'PACK' && a.code)?.code;
  if (!sampleCode) throw new Error('No visible PACK');
  const catalogOk = data => Array.isArray(data.assets);
  const targets = [
    {name:'bff_assets_index', path:'/api/bff/assets', cookie:cellCookie, valid:catalogOk},
    {name:'bff_battery_fabric_query', path:'/api/bff/battery', cookie:packCookie,
      // A PACK lookup makes nine API reads. Separate that budget from the single-read lists.
      query:'?code='+encodeURIComponent(sampleCode), limit:3,
      valid:data => data.registered && data.battery?.code === sampleCode &&
        Array.isArray(data.history) && !Object.values(data.evidenceReadErrors ?? {}).some(Boolean)},
    {name:'bff_transfers', path:'/api/bff/transfers', cookie:recycleCookie,
      valid:data => Array.isArray(data.transfers) && Array.isArray(data.packs)},
  ];
  const results = [];
  for (const target of targets) {
    const stages = [];
    const total = target.limit ?? 25;
    for (const level of new Set(CONCURRENCY_LEVELS.map(n => Math.min(n, total)))) {
      const stage = await runStage(BASE + target.path + (target.query ?? ''), level,
        smoke ? level : total, target.cookie, target.valid);
      stages.push(stage);
      if (stage.ok !== stage.totalRequests) process.exitCode = 1;
    }
    results.push({ name: target.name, path: target.path, stages });
    const last = stages.at(-1);
    console.log(target.name, stages.map(s => s.ok + '/' + s.totalRequests).join(' '),
      smoke ? '' : 'p95=' + last.p95Ms + 'ms');
  }
  if (smoke) return; // Only nine measured reads. No burst or report overwrite.
  const labCookie = await actorCookie('lab-inspector');
  const burst = await runStage(BASE + '/api/bff/assets', 20, 135, labCookie, catalogOk);
  console.log('[RATE_LIMIT_CHECK] ok=%d, HTTP429=%d, failed=%d', burst.ok, burst.rateLimited429, burst.failed);
  if (!burst.rateLimited429 || burst.failed) process.exitCode = 1;
  const report = {
    generatedAt: new Date().toISOString(),
    environment: 'local authenticated workbench',
    limitations: 'Local single-host reads. Per-actor and per-IP limits apply. This does not measure production capacity.',
    concurrencyLevels: CONCURRENCY_LEVELS, rateLimitBurstProof: burst, targets: results,
  };
  const outFile = path.resolve(import.meta.dirname, '../../docs/reports/concurrency-benchmark.json');
  await mkdir(path.dirname(outFile), {recursive: true});
  await writeFile(outFile, JSON.stringify(report, null, 2) + '\n');
  console.log('Updated docs/reports/concurrency-benchmark.json');
}

try {
  await main();
} catch {
  console.error('Local test failed. Check the local site, role sessions and PACK catalog.');
  process.exitCode = 1;
} finally {
  for (const cookie of sessions) {
    const closed = await session({logout:true}, cookie).catch(() => null);
    if (!closed?.ok) {
      console.error('Test session logout failed');
      process.exitCode = 1;
    }
  }
}
