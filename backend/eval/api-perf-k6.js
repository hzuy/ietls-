import http from 'k6/http'
import { check, sleep } from 'k6'

// Kịch bản k6 đo hiệu năng API hệ thống luyện thi IELTS
// Cách chạy: k6 run -e BASE_URL=http://127.0.0.1:5000 -e AUTH_TOKEN=<jwt> backend/eval/api-perf-k6.js
export const options = {
  stages: [
    { duration: '15s', target: 10 }, // Khởi động 10 người dùng đồng thời
    { duration: '30s', target: 25 }, // Tải trung bình 25 VU
    { duration: '30s', target: 50 }, // Tải cao 50 VU
    { duration: '15s', target: 0 },  // Hạ tải
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<1000'],
  },
}

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:5000'
const AUTH_TOKEN = __ENV.AUTH_TOKEN || ''

export default function () {
  const headers = AUTH_TOKEN ? { Authorization: `Bearer ${AUTH_TOKEN}` } : {}

  const r1 = http.get(`${BASE_URL}/api/home`)
  check(r1, { 'GET /api/home 200': (r) => r.status === 200 })

  const r2 = http.get(`${BASE_URL}/api/samples/writing`)
  check(r2, { 'GET /api/samples/writing 200': (r) => r.status === 200 })

  const r3 = http.get(`${BASE_URL}/api/practice/reading`)
  check(r3, { 'GET /api/practice/reading 200': (r) => r.status === 200 })

  if (AUTH_TOKEN) {
    const r4 = http.get(`${BASE_URL}/api/reading/exams`, { headers })
    check(r4, { 'GET /api/reading/exams 200': (r) => r.status === 200 })

    const r5 = http.get(`${BASE_URL}/api/stats/trend`, { headers })
    check(r5, { 'GET /api/stats/trend 200': (r) => r.status === 200 })
  }

  sleep(0.5)
}
