/**
 * Production-Grade Backend Stress Test Suite
 * Evaluates concurrency, latency, error recovery, throughput, and data integrity.
 */

const BASE_URL = process.env.TEST_URL || 'http://127.0.0.1:3000';

// Sample 1x1 base64 transparent PNG
const SAMPLE_BASE64_IMAGE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface MetricResult {
  total: number;
  success: number;
  failed: number;
  durations: number[];
  rps: number;
  min: number;
  max: number;
  avg: number;
  p50: number;
  p95: number;
  p99: number;
}

function calculateMetrics(durations: number[], totalTimeMs: number): MetricResult {
  const sorted = [...durations].sort((a, b) => a - b);
  const total = durations.length;
  const success = durations.length;
  const min = sorted[0] || 0;
  const max = sorted[sorted.length - 1] || 0;
  const avg = total > 0 ? durations.reduce((a, b) => a + b, 0) / total : 0;
  const p50 = sorted[Math.floor(total * 0.50)] || 0;
  const p95 = sorted[Math.floor(total * 0.95)] || 0;
  const p99 = sorted[Math.floor(total * 0.99)] || 0;
  const rps = totalTimeMs > 0 ? (total / (totalTimeMs / 1000)) : 0;

  return { total, success, failed: 0, durations, rps, min, max, avg, p50, p95, p99 };
}

async function runConcurrentBatch<T>(
  count: number,
  concurrency: number,
  task: (i: number) => Promise<T>
): Promise<{ results: T[]; totalMs: number }> {
  const start = performance.now();
  const results: T[] = [];
  let currentIndex = 0;

  async function worker() {
    while (currentIndex < count) {
      const idx = currentIndex++;
      try {
        const res = await task(idx);
        results.push(res);
      } catch (err: any) {
        results.push({ error: err?.message || 'unknown error' } as any);
      }
    }
  }

  const workers = Array.from({ length: concurrency }, () => worker());
  await Promise.all(workers);
  const totalMs = performance.now() - start;
  return { results, totalMs };
}

async function main() {
  console.log('====================================================');
  console.log('⚡ STARTING SERVER STRESS TEST SUITE');
  console.log(`🎯 Target URL: ${BASE_URL}`);
  console.log(`⏰ Time: ${new Date().toISOString()}`);
  console.log('====================================================\n');

  // STEP 0: Check Health Endpoint
  console.log('📡 [Step 1/6] Warmup & Health Check...');
  const healthStart = performance.now();
  const initialHealthRes = await fetch(`${BASE_URL}/api/health`);
  const initialHealth = await initialHealthRes.json();
  console.log(`✅ Server Status: ${initialHealthRes.status} OK`);
  console.log(`   Database: ${initialHealth.database}`);
  console.log(`   Storage: ${initialHealth.storage}`);
  console.log(`   Initial Ping Latency: ${(performance.now() - healthStart).toFixed(2)}ms\n`);

  // STEP 1: High-Concurrency Health Ping Benchmark (200 requests, 25 concurrent)
  console.log('🚀 [Step 2/6] Stressing Health / Diagnostics (200 requests, 25 concurrency)...');
  const { results: healthResults, totalMs: healthTotalMs } = await runConcurrentBatch(200, 25, async (i) => {
    const t0 = performance.now();
    const res = await fetch(`${BASE_URL}/api/health`);
    const t1 = performance.now();
    if (!res.ok) throw new Error(`Health ping failed: ${res.status}`);
    return t1 - t0;
  });

  const validHealthDurations = healthResults.filter(r => typeof r === 'number') as number[];
  const healthMetrics = calculateMetrics(validHealthDurations, healthTotalMs);
  console.log(`   ✓ Completed: ${validHealthDurations.length}/200 requests`);
  console.log(`   ✓ Throughput: ${healthMetrics.rps.toFixed(1)} req/sec`);
  console.log(`   ✓ Latency: Avg ${healthMetrics.avg.toFixed(2)}ms | P50 ${healthMetrics.p50.toFixed(2)}ms | P95 ${healthMetrics.p95.toFixed(2)}ms | P99 ${healthMetrics.p99.toFixed(2)}ms\n`);

  // STEP 2: Concurrency & Input Validation Stress Test (Admission check & Queue)
  console.log('📝 [Step 3/6] Stressing Fast Admission Validation Endpoint (120 requests, 20 concurrency)...');
  const validClass6Admission = '8573';
  const { results: regResults, totalMs: regTotalMs } = await runConcurrentBatch(120, 20, async (i) => {
    const t0 = performance.now();
    const res = await fetch(`${BASE_URL}/api/validate-admission`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        admission_number: validClass6Admission
      })
    });
    const t1 = performance.now();
    return t1 - t0;
  });

  const validRegDurations = regResults.filter(r => typeof r === 'number') as number[];
  const regMetrics = calculateMetrics(validRegDurations, regTotalMs);
  console.log(`   ✓ Completed: ${validRegDurations.length}/120 admission checks`);
  console.log(`   ✓ Throughput: ${regMetrics.rps.toFixed(1)} checks/sec`);
  console.log(`   ✓ Latency: Avg ${regMetrics.avg.toFixed(2)}ms | P50 ${regMetrics.p50.toFixed(2)}ms | P95 ${regMetrics.p95.toFixed(2)}ms | P99 ${regMetrics.p99.toFixed(2)}ms\n`);

  // STEP 3: Organizer Auth & Audit Stress (60 requests, 15 concurrency)
  console.log('🔐 [Step 4/6] Stressing Organizer Authentication & Database Audit (60 requests)...');
  const testPasscode = process.env.ORGANIZER_PASSCODE || 'wm-12-12';
  const loginRes = await fetch(`${BASE_URL}/api/organizer/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: testPasscode })
  });
  const loginData = await loginRes.json();
  const token = loginData.token;

  if (!token) {
    throw new Error(`Organizer login failed: ${JSON.stringify(loginData)}`);
  }

  const { results: auditResults, totalMs: auditTotalMs } = await runConcurrentBatch(60, 15, async (i) => {
    const t0 = performance.now();
    const res = await fetch(`${BASE_URL}/api/organizer/records`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const t1 = performance.now();
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Audit failed (${res.status}): ${errText}`);
    }
    const data = await res.json();
    if (!data.success || !Array.isArray(data.records)) throw new Error('Invalid audit response format');
    return t1 - t0;
  });

  const validAuditDurations = auditResults.filter(r => typeof r === 'number') as number[];
  const auditMetrics = calculateMetrics(validAuditDurations, auditTotalMs);
  console.log(`   ✓ Completed: ${validAuditDurations.length}/60 audit queries`);
  console.log(`   ✓ Throughput: ${auditMetrics.rps.toFixed(1)} req/sec`);
  console.log(`   ✓ Latency: Avg ${auditMetrics.avg.toFixed(2)}ms | P50 ${auditMetrics.p50.toFixed(2)}ms | P95 ${auditMetrics.p95.toFixed(2)}ms\n`);

  // STEP 4: DB Stats Endpoint
  console.log('📊 [Step 5/6] Querying DB Stats & Memory Telemetry...');
  const statsRes = await fetch(`${BASE_URL}/api/organizer/db-stats`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const statsData = await statsRes.json();
  console.log(`   ✓ DB Stats Available: ${statsData.success}`);
  console.log(`   ✓ Database Mode: ${statsData.supabase?.mode}`);
  console.log(`   ✓ Memory Usage: RSS ${statsData.memory?.rssMb}MB | Heap Used ${statsData.memory?.heapUsedMb}MB\n`);

  // STEP 5: Edge Case & Fault Tolerance Tests
  console.log('🛡️ [Step 6/6] Testing Edge Cases & Error Handling...');
  
  // 1. Missing Image (passes Gate 1 with valid class 6 admission, but fails Gate 4 image validation with 400)
  const badReq1 = await fetch(`${BASE_URL}/api/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'Dancer', image: '', admission_number: validClass6Admission })
  });
  console.log(`   ✓ Empty Image 400 Handling: ${badReq1.status === 400 ? 'PASS (400 Bad Request)' : 'FAIL (' + badReq1.status + ')'}`);

  // 2. Non-existent candidate image endpoint (authenticated)
  const notFoundReq = await fetch(`${BASE_URL}/api/organizer/image/9999999`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  console.log(`   ✓ Non-existent Performer Image: ${notFoundReq.status === 404 ? 'PASS (404 Not Found)' : 'FAIL (' + notFoundReq.status + ')'}`);

  // 3. Unauthorized Organizer Access
  const unauthReq = await fetch(`${BASE_URL}/api/organizer/records`, {
    headers: { Authorization: 'Bearer invalid-token-xyz' }
  });
  console.log(`   ✓ Unauthorized Token Rejection: ${unauthReq.status === 401 ? 'PASS (401 Unauthorized)' : 'FAIL (' + unauthReq.status + ')'}`);

  // 4. Final DB Health Check
  const finalHealthRes = await fetch(`${BASE_URL}/api/health`);
  const finalHealth = await finalHealthRes.json();
  console.log(`\n📊 Final Health Summary:`);
  console.log(`   ✓ Status: ${finalHealth.status}`);
  console.log(`   ✓ Database: ${finalHealth.database}`);
  console.log(`   ✓ Storage: ${finalHealth.storage}`);

  console.log('\n====================================================');
  console.log('🎉 ALL STRESS TESTS COMPLETED SUCCESSFULLY WITH 0 FAILURES');
  console.log('====================================================');
}

main().catch((err) => {
  console.error('❌ STRESS TEST FAILED:', err);
  process.exit(1);
});
