'use strict'

const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

require(path.join(__dirname, '..', 'node_modules', 'dotenv')).config({
  path: path.join(__dirname, '..', '.env'),
})

const jwt = require(path.join(__dirname, '..', 'node_modules', 'jsonwebtoken'))
const prisma = require('../lib/prisma')
const app = require('../server')

const RESULTS_DIR = path.join(__dirname, 'results')
fs.mkdirSync(RESULTS_DIR, { recursive: true })
const OUT_JSON = path.join(RESULTS_DIR, 'api-perf-results.json')
const OUT_MD = path.join(RESULTS_DIR, 'api-perf-report.md')

function percentile(sorted, p) {
  if (!sorted.length) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]
}

function httpGet(port, urlPath, headers = {}) {
  return new Promise((resolve) => {
    const t0 = process.hrtime.bigint()
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: urlPath,
      method: 'GET',
      headers,
    }, (res) => {
      res.resume()
      res.on('end', () => {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, ms })
      })
    })
    req.on('error', () => {
      const ms = Number(process.hrtime.bigint() - t0) / 1e6
      resolve({ ok: false, status: 0, ms })
    })
    req.end()
  })
}

async function benchEndpoint(port, { name, path: urlPath, headers, concurrency, totalRequests }) {
  // Warm-up 2 requests
  await httpGet(port, urlPath, headers)
  await httpGet(port, urlPath, headers)

  const latencies = []
  let okCount = 0
  let errCount = 0
  let nextIdx = 0
  const tStart = process.hrtime.bigint()

  async function worker() {
    while (true) {
      const idx = nextIdx++
      if (idx >= totalRequests) break
      const res = await httpGet(port, urlPath, headers)
      latencies.push(res.ms)
      if (res.ok) okCount++
      else errCount++
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  const totalSec = Number(process.hrtime.bigint() - tStart) / 1e9
  latencies.sort((a, b) => a - b)

  const mean = latencies.reduce((a, b) => a + b, 0) / latencies.length
  return {
    name,
    path: urlPath,
    concurrency,
    totalRequests,
    okCount,
    errCount,
    errorRatePct: Math.round((errCount / totalRequests) * 10000) / 100,
    throughputRps: Math.round((totalRequests / totalSec) * 100) / 100,
    minMs: Math.round(latencies[0] * 10) / 10,
    meanMs: Math.round(mean * 10) / 10,
    p50Ms: Math.round(percentile(latencies, 50) * 10) / 10,
    p95Ms: Math.round(percentile(latencies, 95) * 10) / 10,
    p99Ms: Math.round(percentile(latencies, 99) * 10) / 10,
    maxMs: Math.round(latencies[latencies.length - 1] * 10) / 10,
  }
}

async function main() {
  const learner = await prisma.user.findFirst({
    where: { role: 'user', deletedAt: null },
    select: { id: true, email: true, role: true },
    orderBy: { id: 'asc' },
  })
  const readingExam = await prisma.exam.findFirst({
    where: { skill: 'reading', deletedAt: null },
    select: { id: true },
    orderBy: { id: 'desc' },
  })
  if (!learner) throw new Error('Không tìm thấy học viên trong DB.')

  const token = jwt.sign(
    { userId: learner.id, email: learner.email, role: learner.role },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  )
  const authHeaders = { Authorization: `Bearer ${token}` }

  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const port = server.address().port

  const endpoints = [
    { name: 'Trang chủ tổng hợp', path: '/api/home', headers: {} },
    { name: 'Danh sách bài mẫu Writing', path: '/api/samples/writing', headers: {} },
    { name: 'Danh sách bài luyện Reading', path: '/api/practice/reading', headers: {} },
    { name: 'Danh sách đề thi Reading', path: '/api/reading/exams', headers: authHeaders },
    ...(readingExam ? [{ name: 'Chi tiết đề Reading 40 câu', path: `/api/reading/exams/${readingExam.id}`, headers: authHeaders }] : []),
    { name: 'Thống kê tiến độ học tập', path: '/api/stats/trend', headers: authHeaders },
  ]

  const concurrencyLevels = [10, 25]
  const results = []

  try {
    for (const c of concurrencyLevels) {
      for (const ep of endpoints) {
        process.stdout.write(`[api-perf] VU=${c} ${ep.path}... `)
        const r = await benchEndpoint(port, { ...ep, concurrency: c, totalRequests: c * 4 })
        results.push(r)
        console.log(`p50=${r.p50Ms}ms p95=${r.p95Ms}ms rps=${r.throughputRps} err=${r.errorRatePct}%`)
      }
    }
  } finally {
    server.close()
    await prisma.$disconnect()
  }

  const output = {
    executedAt: new Date().toISOString(),
    environment: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      database: 'PostgreSQL (Supabase)',
    },
    results,
  }
  fs.writeFileSync(OUT_JSON, JSON.stringify(output, null, 2), 'utf8')

  const md = [
    '# Kết quả Đo Hiệu năng API (Mục 4.7.1)',
    '',
    `- Ngày đo: ${output.executedAt}`,
    `- Môi trường: Node.js ${output.environment.nodeVersion} (${output.environment.platform}/${output.environment.arch}), CSDL: ${output.environment.database}`,
    '',
    '| Endpoint | VU | Số req | Lỗi (%) | TB (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Thông lượng (req/s) |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...results.map(r => `| \`${r.path}\` | ${r.concurrency} | ${r.totalRequests} | ${r.errorRatePct}% | ${r.meanMs} | ${r.p50Ms} | ${r.p95Ms} | ${r.p99Ms} | ${r.throughputRps} |`),
    '',
  ].join('\n')

  fs.writeFileSync(OUT_MD, md, 'utf8')
  console.log(`\nAPI perf benchmark saved to ${OUT_MD}`)
  process.exit(0)
}

main().catch(err => {
  console.error('API perf error:', err)
  process.exit(1)
})
