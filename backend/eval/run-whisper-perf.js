'use strict'

const fs = require('node:fs')
const path = require('node:path')

require(path.join(__dirname, '..', 'node_modules', 'dotenv')).config({
  path: path.join(__dirname, '..', '.env'),
})

const Groq = require(path.join(__dirname, '..', 'node_modules', 'groq-sdk'))
const { generateExaminerVoice } = require('../services/deepgramService')

const RESULTS_DIR = path.join(__dirname, 'results')
fs.mkdirSync(RESULTS_DIR, { recursive: true })
const TMP_MP3 = path.join(RESULTS_DIR, 'sample-speaking-clip.mp3')
const OUT_JSON = path.join(RESULTS_DIR, 'whisper-perf-results.json')

async function main() {
  const sampleText = 'I really enjoy living in my hometown because the atmosphere is peaceful and the street food is both affordable and delicious. In the evenings, I usually go for a walk around the lake with my friends to unwind after classes.'

  let ttsLatencyMs = null
  if (!fs.existsSync(TMP_MP3)) {
    const t0 = Date.now()
    const buf = await generateExaminerVoice(sampleText)
    ttsLatencyMs = Date.now() - t0
    fs.writeFileSync(TMP_MP3, buf)
    console.log(`[TTS Deepgram aura-asteria-en] generated ${buf.length} bytes in ${ttsLatencyMs}ms`)
  }

  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY })
  const runs = []
  for (let i = 1; i <= 5; i++) {
    const t0 = Date.now()
    const tr = await groq.audio.transcriptions.create({
      file: fs.createReadStream(TMP_MP3),
      model: 'whisper-large-v3',
      response_format: 'verbose_json',
      temperature: 0,
    })
    const ms = Date.now() - t0
    runs.push({ run: i, latencyMs: ms, text: tr.text, durationSec: tr.duration })
    console.log(`[Whisper whisper-large-v3] run ${i}/5: ${ms}ms | audio=${tr.duration}s | text="${String(tr.text).slice(0, 60)}..."`)
  }

  const times = runs.map(r => r.latencyMs).sort((a, b) => a - b)
  const summary = {
    executedAt: new Date().toISOString(),
    ttsDeepgramLatencyMs: ttsLatencyMs,
    audioBytes: fs.statSync(TMP_MP3).size,
    audioDurationSec: runs[0]?.durationSec ?? null,
    whisperModel: 'whisper-large-v3',
    runs,
    latencyMs: {
      min: times[0],
      mean: Math.round(times.reduce((a, b) => a + b, 0) / times.length),
      p50: times[Math.floor(times.length / 2)],
      max: times[times.length - 1],
    },
  }
  fs.writeFileSync(OUT_JSON, JSON.stringify(summary, null, 2), 'utf8')
  console.log('Saved:', OUT_JSON)
  process.exit(0)
}

main().catch(err => {
  console.error('Whisper perf error:', err)
  process.exit(1)
})
