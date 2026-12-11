'use strict'

const fs = require('node:fs')
const path = require('node:path')

// Load backend/.env before importing AI client modules
require(path.join(__dirname, '..', 'node_modules', 'dotenv')).config({
  path: path.join(__dirname, '..', '.env'),
})

const { requestGradingJson } = require('../lib/groqClient')
const {
  preCheckEssay,
  buildWritingGradingPrompt,
  applyWritingGradingRules,
} = require('../lib/writingGrading')
const {
  analyzeTranscript,
  isInsufficient,
  insufficientFeedback,
  buildSpeakingGradingPrompt,
  applySpeakingGradingRules,
} = require('../lib/speakingAttempt')

const DATASETS_DIR = path.join(__dirname, 'datasets')
const RESULTS_DIR = path.join(__dirname, 'results')
fs.mkdirSync(RESULTS_DIR, { recursive: true })

const WRITING_DATASET = path.join(DATASETS_DIR, 'writing-benchmark.json')
const SPEAKING_DATASET = path.join(DATASETS_DIR, 'speaking-benchmark.json')
const WRITING_RAW_OUT = path.join(RESULTS_DIR, 'writing-eval-raw.json')
const SPEAKING_RAW_OUT = path.join(RESULTS_DIR, 'speaking-eval-raw.json')
const SUMMARY_JSON_OUT = path.join(RESULTS_DIR, 'grading-eval-summary.json')
const SUMMARY_MD_OUT = path.join(RESULTS_DIR, 'grading-eval-report.md')

function parseArgs(argv) {
  const args = { runs: 3, only: 'all', summarizeOnly: false, delayMs: 250, concurrency: 3 }
  for (const a of argv.slice(2)) {
    if (a.startsWith('--runs=')) args.runs = Math.max(1, parseInt(a.split('=')[1], 10) || 3)
    else if (a.startsWith('--only=')) args.only = a.split('=')[1]
    else if (a.startsWith('--delay=')) args.delayMs = Math.max(0, parseInt(a.split('=')[1], 10) || 250)
    else if (a.startsWith('--concurrency=')) args.concurrency = Math.max(1, parseInt(a.split('=')[1], 10) || 3)
    else if (a === '--summarize-only') args.summarizeOnly = true
  }
  return args
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

function loadJson(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback
  return JSON.parse(fs.readFileSync(filePath, 'utf8'))
}

function saveJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8')
}

async function gradeWritingOnce(item) {
  const minWords = item.taskNumber === 1 ? 150 : 250
  const preCheck = preCheckEssay(item.essay, item.taskPrompt, minWords)
  const wordCount = preCheck.wordCount
  const t0 = Date.now()

  if (preCheck.isGibberish) {
    return {
      overall: 1.0,
      criteria: {
        task_achievement: 1.0,
        coherence_cohesion: 1.0,
        lexical_resource: 1.0,
        grammatical_range: 1.0,
      },
      relevance: 'gibberish',
      wordCount,
      latencyMs: Date.now() - t0,
    }
  }

  const prompt = buildWritingGradingPrompt({
    taskPrompt: item.taskPrompt,
    taskNumber: item.taskNumber,
    essay: item.essay,
    wordCount,
    hasImage: false,
  })

  let usedProvider = null
  let usedModel = null
  const rawFeedback = await requestGradingJson(prompt, {
    temperature: 0.1,
    onDiagnostic: (d) => {
      if (d?.phase === 'provider') {
        usedProvider = d.provider
        usedModel = d.model
      }
    },
  })
  const feedback = applyWritingGradingRules(rawFeedback, wordCount, minWords, item.essay)
  const latencyMs = Date.now() - t0

  return {
    overall: Number(feedback.overall),
    criteria: {
      task_achievement: Number(feedback.criteria?.task_achievement?.score ?? 0),
      coherence_cohesion: Number(feedback.criteria?.coherence_cohesion?.score ?? 0),
      lexical_resource: Number(feedback.criteria?.lexical_resource?.score ?? 0),
      grammatical_range: Number(feedback.criteria?.grammatical_range?.score ?? 0),
    },
    relevance: feedback.relevance || 'on_topic',
    appliedCaps: feedback.appliedCaps || [],
    wordCount,
    provider: usedProvider,
    model: usedModel,
    latencyMs,
  }
}

async function gradeSpeakingOnce(item) {
  const transcriptStr = typeof item.transcript === 'string'
    ? item.transcript
    : JSON.stringify(item.transcript)
  const analysis = analyzeTranscript(transcriptStr)
  const t0 = Date.now()

  if (isInsufficient(item.partNumber, analysis)) {
    const fb = insufficientFeedback()
    return {
      overall: fb.overall,
      criteria: { fluency: 0, vocabulary: 0, grammar: 0, pronunciation: 0 },
      meaningfulWords: analysis.meaningfulWords,
      latencyMs: Date.now() - t0,
    }
  }

  const prompt = buildSpeakingGradingPrompt({
    partNumber: item.partNumber,
    partQuestions: item.partQuestions,
    analysis,
  })

  let usedProvider = null
  let usedModel = null
  const feedback = await requestGradingJson(prompt, {
    onDiagnostic: (d) => {
      if (d?.phase === 'provider') {
        usedProvider = d.provider
        usedModel = d.model
      }
    },
  })
  applySpeakingGradingRules(feedback, analysis, { partNumber: item.partNumber })
  const latencyMs = Date.now() - t0

  return {
    overall: Number(feedback.overall),
    criteria: {
      fluency: Number(feedback.criteria?.fluency?.score ?? 0),
      vocabulary: Number(feedback.criteria?.vocabulary?.score ?? 0),
      grammar: Number(feedback.criteria?.grammar?.score ?? 0),
      pronunciation: Number(feedback.criteria?.pronunciation?.score ?? 0),
    },
    offTopic: Boolean(feedback.offTopic),
    meaningfulWords: analysis.meaningfulWords,
    provider: usedProvider,
    model: usedModel,
    latencyMs,
  }
}

async function runSkillEval({ skill, datasetPath, outPath, gradeOnce, runs, delayMs, concurrency = 3 }) {
  const dataset = loadJson(datasetPath, [])
  const existing = loadJson(outPath, {
    skill,
    startedAt: new Date().toISOString(),
    modelConfig: {
      primary: process.env.GEMINI_API_KEY ? `gemini (${process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'})` : 'none',
      fallback: process.env.GROQ_API_KEY ? `groq (${process.env.GROQ_MODEL || 'openai/gpt-oss-120b'})` : 'none',
    },
    runsPerSample: runs,
    items: {},
  })

  // Build flat queue of remaining (item, runIdx) tasks
  const queue = []
  for (let i = 0; i < dataset.length; i++) {
    const item = dataset[i]
    if (!existing.items[item.id]) {
      existing.items[item.id] = {
        id: item.id,
        topic: item.topic,
        taskNumber: item.taskNumber ?? null,
        partNumber: item.partNumber ?? null,
        referenceBand: item.referenceBand,
        referenceNotes: item.referenceNotes,
        runs: [],
      }
    }
    const existingCount = existing.items[item.id].runs.length
    for (let r = existingCount + 1; r <= runs; r++) {
      queue.push({ item, index: i, runIdx: r })
    }
  }

  let cursor = 0
  async function worker() {
    while (true) {
      const taskIdx = cursor++
      if (taskIdx >= queue.length) break
      const { item, index, runIdx } = queue[taskIdx]
      const record = existing.items[item.id]
      try {
        const res = await gradeOnce(item)
        record.runs.push({ run: runIdx, timestamp: new Date().toISOString(), ...res })
        saveJson(outPath, existing)
        console.log(`[${skill}] ${item.id} (${index + 1}/${dataset.length}) run ${runIdx}/${runs} (ref=${item.referenceBand}) => AI=${res.overall} [${res.provider || '?'}/${res.model || '?'}] (${res.latencyMs}ms)`)
      } catch (err) {
        console.warn(`[${skill}] ${item.id} run ${runIdx} ERROR: ${err.message} — retrying in 3s...`)
        await sleep(3000)
        const res = await gradeOnce(item)
        record.runs.push({ run: runIdx, timestamp: new Date().toISOString(), ...res })
        saveJson(outPath, existing)
        console.log(`[${skill}] ${item.id} (${index + 1}/${dataset.length}) run ${runIdx}/${runs} RETRY OK => AI=${res.overall} (${res.latencyMs}ms)`)
      }
      if (delayMs > 0) await sleep(delayMs)
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, queue.length)) }, () => worker()))

  existing.completedAt = new Date().toISOString()
  saveJson(outPath, existing)
  return existing
}

// ── Statistical helpers ──────────────────────────────────────────────────────
function mean(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0
}

function stdDev(arr) {
  if (arr.length <= 1) return 0
  const m = mean(arr)
  return Math.sqrt(arr.reduce((s, x) => s + (x - m) ** 2, 0) / arr.length)
}

function percentile(arr, p) {
  if (!arr.length) return 0
  const sorted = [...arr].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]
}

function pearsonR(xs, ys) {
  if (xs.length !== ys.length || xs.length < 2) return 0
  const mx = mean(xs)
  const my = mean(ys)
  let num = 0, dx2 = 0, dy2 = 0
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - mx
    const dy = ys[i] - my
    num += dx * dy
    dx2 += dx * dx
    dy2 += dy * dy
  }
  const denom = Math.sqrt(dx2 * dy2)
  return denom === 0 ? 0 : num / denom
}

function ranks(arr) {
  const indexed = arr.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v)
  const out = new Array(arr.length)
  let i = 0
  while (i < indexed.length) {
    let j = i
    while (j + 1 < indexed.length && indexed[j + 1].v === indexed[i].v) j++
    const avgRank = (i + j) / 2 + 1
    for (let k = i; k <= j; k++) out[indexed[k].i] = avgRank
    i = j + 1
  }
  return out
}

function spearmanRho(xs, ys) {
  return pearsonR(ranks(xs), ranks(ys))
}

function roundHalf(n) {
  return Math.round(n * 2) / 2
}

function r3(n) { return Math.round(n * 1000) / 1000 }
function r2(n) { return Math.round(n * 100) / 100 }

function computeSkillSummary(rawData) {
  const items = Object.values(rawData.items || {}).filter(x => Array.isArray(x.runs) && x.runs.length > 0)
  if (!items.length) return null

  const refs = []
  const aiMeans = []
  const aiRounded = []
  const allRefs = []
  const allScores = []
  const latencies = []
  const stdDevs = []
  const ranges = []
  const errorCases = []
  const perItem = []

  for (const item of items) {
    const scores = item.runs.map(r => Number(r.overall))
    const mScore = mean(scores)
    const roundedMean = roundHalf(mScore)
    const sd = stdDev(scores)
    const rng = Math.max(...scores) - Math.min(...scores)
    const signedErr = mScore - item.referenceBand
    const absErr = Math.abs(signedErr)
    const roundedAbsErr = Math.abs(roundedMean - item.referenceBand)

    refs.push(item.referenceBand)
    aiMeans.push(mScore)
    aiRounded.push(roundedMean)
    stdDevs.push(sd)
    ranges.push(rng)

    for (const r of item.runs) {
      allRefs.push(item.referenceBand)
      allScores.push(Number(r.overall))
      if (Number.isFinite(r.latencyMs)) latencies.push(r.latencyMs)
    }

    const row = {
      id: item.id,
      topic: item.topic,
      subType: item.taskNumber != null ? `Task ${item.taskNumber}` : `Part ${item.partNumber}`,
      referenceBand: item.referenceBand,
      runs: scores,
      meanAI: r2(mScore),
      roundedAI: roundedMean,
      signedError: r2(signedErr),
      absError: r2(absErr),
      stdDev: r3(sd),
      range: r2(rng),
      avgLatencyMs: Math.round(mean(item.runs.map(r => r.latencyMs || 0))),
      lastCriteria: item.runs[item.runs.length - 1]?.criteria || null,
      referenceNotes: item.referenceNotes,
    }
    perItem.push(row)
    if (roundedAbsErr > 0.5 || absErr > 0.5) {
      errorCases.push(row)
    }
  }

  // Metrics on mean of 3 runs (primary) and individual runs
  const absErrorsMean = refs.map((r, i) => Math.abs(aiMeans[i] - r))
  const signedErrorsMean = refs.map((r, i) => aiMeans[i] - r)
  const absErrorsAll = allRefs.map((r, i) => Math.abs(allScores[i] - r))

  // Per-criterion metrics (mean across 3 runs vs item's referenceBand)
  const criterionKeys = rawData.skill === 'writing'
    ? ['task_achievement', 'coherence_cohesion', 'lexical_resource', 'grammatical_range']
    : ['fluency', 'vocabulary', 'grammar', 'pronunciation']
  const perCriterion = {}
  for (const ck of criterionKeys) {
    const cMeans = items.map(it => mean(it.runs.map(r => Number(r.criteria?.[ck] ?? 0))))
    const cAbs = refs.map((r, i) => Math.abs(cMeans[i] - r))
    const cSigned = refs.map((r, i) => cMeans[i] - r)
    perCriterion[ck] = {
      mae: r3(mean(cAbs)),
      meanBias: r3(mean(cSigned)),
      within05Count: cAbs.filter(e => e <= 0.5 + 1e-9).length,
      within05Rate: r2((cAbs.filter(e => e <= 0.5 + 1e-9).length / items.length) * 100),
      within10Rate: r2((cAbs.filter(e => e <= 1.0 + 1e-9).length / items.length) * 100),
      pearsonR: r3(pearsonR(refs, cMeans)),
    }
  }

  // Provider breakdown (Gemini vs Groq across individual runs)
  const providerGroups = {}
  for (const it of items) {
    for (const r of it.runs) {
      const p = r.provider || 'unrecorded'
      if (!providerGroups[p]) providerGroups[p] = { refs: [], scores: [], latencies: [] }
      providerGroups[p].refs.push(it.referenceBand)
      providerGroups[p].scores.push(Number(r.overall))
      if (Number.isFinite(r.latencyMs)) providerGroups[p].latencies.push(r.latencyMs)
    }
  }
  const providerCounts = {}
  const byProvider = {}
  for (const [p, g] of Object.entries(providerGroups)) {
    const n = g.scores.length
    providerCounts[p] = n
    const abs = g.refs.map((ref, i) => Math.abs(g.scores[i] - ref))
    const signed = g.refs.map((ref, i) => g.scores[i] - ref)
    byProvider[p] = {
      count: n,
      sharePct: r2((n / allScores.length) * 100),
      mae: r3(mean(abs)),
      meanBias: r3(mean(signed)),
      within05Count: abs.filter(e => e <= 0.5 + 1e-9).length,
      within05Rate: r2((abs.filter(e => e <= 0.5 + 1e-9).length / n) * 100),
      within10Rate: r2((abs.filter(e => e <= 1.0 + 1e-9).length / n) * 100),
      pearsonR: g.refs.length >= 2 ? r3(pearsonR(g.refs, g.scores)) : null,
      meanLatencyMs: g.latencies.length ? Math.round(mean(g.latencies)) : null,
      p50LatencyMs: g.latencies.length ? Math.round(percentile(g.latencies, 50)) : null,
    }
  }

  const summary = {
    skill: rawData.skill,
    sampleCount: items.length,
    runsPerSample: rawData.runsPerSample || 3,
    totalEvaluations: allScores.length,
    modelConfig: rawData.modelConfig,
    providerCounts,
    byProvider,
    accuracyBySampleMean: {
      mae: r3(mean(absErrorsMean)),
      rmse: r3(Math.sqrt(mean(absErrorsMean.map(e => e * e)))),
      meanBias: r3(mean(signedErrorsMean)),
      within05Rate: r2((absErrorsMean.filter(e => e <= 0.5).length / items.length) * 100),
      within05Count: absErrorsMean.filter(e => e <= 0.5).length,
      within10Rate: r2((absErrorsMean.filter(e => e <= 1.0).length / items.length) * 100),
      within10Count: absErrorsMean.filter(e => e <= 1.0).length,
      exactRoundedRate: r2((refs.filter((r, i) => aiRounded[i] === r).length / items.length) * 100),
      pearsonR: r3(pearsonR(refs, aiMeans)),
      spearmanRho: r3(spearmanRho(refs, aiMeans)),
    },
    perCriterion,
    accuracyAcrossAllRuns: {
      mae: r3(mean(absErrorsAll)),
      within05Rate: r2((absErrorsAll.filter(e => e <= 0.5).length / allScores.length) * 100),
      within10Rate: r2((absErrorsAll.filter(e => e <= 1.0).length / allScores.length) * 100),
      pearsonR: r3(pearsonR(allRefs, allScores)),
    },
    stability3Runs: {
      meanStdDev: r3(mean(stdDevs)),
      maxRange: r2(Math.max(...ranges)),
      exactAll3Count: ranges.filter(r => r === 0).length,
      exactAll3Rate: r2((ranges.filter(r => r === 0).length / items.length) * 100),
      rangeWithin05Count: ranges.filter(r => r <= 0.5).length,
      rangeWithin05Rate: r2((ranges.filter(r => r <= 0.5).length / items.length) * 100),
    },
    latencyMs: {
      count: latencies.length,
      min: Math.round(Math.min(...latencies)),
      mean: Math.round(mean(latencies)),
      p50: Math.round(percentile(latencies, 50)),
      p95: Math.round(percentile(latencies, 95)),
      max: Math.round(Math.max(...latencies)),
    },
    errorCases: errorCases.sort((a, b) => b.absError - a.absError),
    perItem,
  }

  return summary
}

function buildMarkdownReport(summary) {
  const lines = [
    '# Báo cáo Đánh giá Chất lượng Chấm điểm AI (Writing & Speaking)',
    '',
    `- Ngày thực hiện: ${new Date().toISOString()}`,
    '',
  ]
  for (const key of ['writing', 'speaking']) {
    const s = summary[key]
    if (!s) continue
    const title = key === 'writing' ? 'IELTS Writing' : 'IELTS Speaking'
    lines.push(`## ${title} (${s.sampleCount} bài × ${s.runsPerSample} lần = ${s.totalEvaluations} lượt chấm)`)
    lines.push('')
    lines.push(`- **Mô hình:** Chính = \`${s.modelConfig.primary}\` | Dự phòng = \`${s.modelConfig.fallback}\``)
    lines.push(`- **MAE (trung bình 3 lần):** ${s.accuracyBySampleMean.mae} band | **RMSE:** ${s.accuracyBySampleMean.rmse} band | **Bias (AI − Tham chiếu):** ${s.accuracyBySampleMean.meanBias >= 0 ? '+' : ''}${s.accuracyBySampleMean.meanBias} band`)
    lines.push(`- **Tỷ lệ lệch ≤ 0,5 band:** ${s.accuracyBySampleMean.within05Count}/${s.sampleCount} (${s.accuracyBySampleMean.within05Rate}%) | **≤ 1,0 band:** ${s.accuracyBySampleMean.within10Count}/${s.sampleCount} (${s.accuracyBySampleMean.within10Rate}%)`)
    lines.push(`- **Tương quan Pearson (r):** ${s.accuracyBySampleMean.pearsonR} | **Spearman (ρ):** ${s.accuracyBySampleMean.spearmanRho}`)
    lines.push(`- **Độ ổn định 3 lần chấm:** SD trung bình = ${s.stability3Runs.meanStdDev} band | Trùng khít 3/3 lần = ${s.stability3Runs.exactAll3Count}/${s.sampleCount} (${s.stability3Runs.exactAll3Rate}%) | Chênh lệch max−min ≤ 0,5 band = ${s.stability3Runs.rangeWithin05Count}/${s.sampleCount} (${s.stability3Runs.rangeWithin05Rate}%)`)
    lines.push(`- **Thời gian chấm AI thật:** min = ${(s.latencyMs.min / 1000).toFixed(2)}s | TB = ${(s.latencyMs.mean / 1000).toFixed(2)}s | p50 = ${(s.latencyMs.p50 / 1000).toFixed(2)}s | p95 = ${(s.latencyMs.p95 / 1000).toFixed(2)}s | max = ${(s.latencyMs.max / 1000).toFixed(2)}s`)
    lines.push('')
    if (s.byProvider && Object.keys(s.byProvider).some(k => k !== 'unrecorded')) {
      lines.push('### Phân tách kết quả theo nhà cung cấp AI (trên từng lượt chấm)')
      lines.push('| Nhà cung cấp | Số lượt | Tỷ lệ | MAE (band) | Bias | Lệch ≤ 0,5 band | Pearson r | Thời gian TB |')
      lines.push('|---|---:|---:|---:|---:|---:|---:|---:|')
      for (const [prov, pm] of Object.entries(s.byProvider)) {
        const rStr = pm.pearsonR != null ? pm.pearsonR.toFixed(3) : '—'
        const latStr = pm.meanLatencyMs != null ? `${(pm.meanLatencyMs / 1000).toFixed(2)}s` : '—'
        lines.push(`| ${prov} | ${pm.count}/${s.totalEvaluations} | ${pm.sharePct}% | ${pm.mae.toFixed(2)} | ${pm.meanBias >= 0 ? '+' : ''}${pm.meanBias.toFixed(2)} | ${pm.within05Count}/${pm.count} (${pm.within05Rate}%) | ${rStr} | ${latStr} |`)
      }
      lines.push('')
    }
    if (s.perCriterion) {
      const labelMap = {
        task_achievement: 'Task Achievement / Response (TA/TR)',
        coherence_cohesion: 'Coherence & Cohesion (CC)',
        lexical_resource: 'Lexical Resource (LR)',
        grammatical_range: 'Grammatical Range & Accuracy (GRA)',
        fluency: 'Fluency & Coherence (FC)',
        vocabulary: 'Lexical Resource (LR)',
        grammar: 'Grammatical Range & Accuracy (GRA)',
        pronunciation: 'Pronunciation (P — ước lượng từ transcript)',
      }
      lines.push('### Sai số theo từng tiêu chí (so với band tham chiếu của bài)')
      lines.push('| Tiêu chí | MAE (band) | Bias | Lệch ≤ 0,5 band | Pearson r |')
      lines.push('|---|---:|---:|---:|---:|')
      for (const [ck, cm] of Object.entries(s.perCriterion)) {
        lines.push(`| ${labelMap[ck] || ck} | ${cm.mae.toFixed(2)} | ${cm.meanBias >= 0 ? '+' : ''}${cm.meanBias.toFixed(2)} | ${cm.within05Count}/${s.sampleCount} (${cm.within05Rate}%) | ${cm.pearsonR.toFixed(3)} |`)
      }
      lines.push('')
    }
    if (s.errorCases.length) {
      lines.push(`### Các ca lệch > 0,5 band (${s.errorCases.length} bài)`)
      lines.push('| Mã | Phân loại | Chủ đề | Điểm tham chiếu | 3 lần AI | TB AI | Sai số |')
      lines.push('|---|---|---|---:|---|---:|---:|')
      for (const c of s.errorCases) {
        lines.push(`| ${c.id} | ${c.subType} | ${c.topic} | ${c.referenceBand.toFixed(1)} | ${c.runs.join(', ')} | ${c.meanAI.toFixed(2)} | ${c.signedError >= 0 ? '+' : ''}${c.signedError.toFixed(2)} |`)
      }
      lines.push('')
    }
  }
  return lines.join('\n')
}

async function main() {
  const args = parseArgs(process.argv)

  if (!args.summarizeOnly) {
    if (args.only === 'all' || args.only === 'writing') {
      await runSkillEval({
        skill: 'writing',
        datasetPath: WRITING_DATASET,
        outPath: WRITING_RAW_OUT,
        gradeOnce: gradeWritingOnce,
        runs: args.runs,
        delayMs: args.delayMs,
        concurrency: args.concurrency,
      })
    }
    if (args.only === 'all' || args.only === 'speaking') {
      await runSkillEval({
        skill: 'speaking',
        datasetPath: SPEAKING_DATASET,
        outPath: SPEAKING_RAW_OUT,
        gradeOnce: gradeSpeakingOnce,
        runs: args.runs,
        delayMs: args.delayMs,
        concurrency: args.concurrency,
      })
    }
  }

  const writingRaw = loadJson(WRITING_RAW_OUT, null)
  const speakingRaw = loadJson(SPEAKING_RAW_OUT, null)
  const summary = {
    generatedAt: new Date().toISOString(),
    writing: writingRaw ? computeSkillSummary(writingRaw) : null,
    speaking: speakingRaw ? computeSkillSummary(speakingRaw) : null,
  }
  saveJson(SUMMARY_JSON_OUT, summary)
  fs.writeFileSync(SUMMARY_MD_OUT, buildMarkdownReport(summary), 'utf8')
  console.log('\n=== SUMMARY WRITTEN ===')
  console.log(SUMMARY_MD_OUT)
}

main().catch(err => {
  console.error('Fatal eval error:', err)
  process.exit(1)
})
