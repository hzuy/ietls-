import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { BACKEND_URL } from '../utils/media'
import { formatExamDisplayTitle } from '../utils/examTitle'

import { getSpeakingExam, submitSpeakingExam, getSpeakingStatus, getFullTestStatus, getSpeakingMyResults, retrySpeakingGrading, getSpeakingSampleAnswer, getSpeakingSampleAnswersBatch } from '../services/examService'
import { saveDraft, loadDraft, clearDraft, isDataEmpty, formatSavedAt } from '../services/draftService'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { queryClient } from '../lib/queryClient'
import { useBrowserHistoryGuard } from '../hooks/useBrowserHistoryGuard'
import { useSpeechRecording } from '../hooks/useSpeechRecording'
import { Mic, X, Square, Play, Pause, AlertCircle, RotateCcw, Eye, Volume2, History, CheckCircle2, ChevronUp, ChevronDown, Share, BookOpen } from 'lucide-react'
import ReportIssueButton from '../components/common/ReportIssueButton'
import { SkeletonExamPage } from '../components/skeletons'
import ExamErrorState from '../components/exam/ExamErrorState'
import InlineCorrections from '../components/exam/InlineCorrections'
import ExitConfirmModal from '../components/common/ExitConfirmModal'

const CRITERIA_LABELS = {
  fluency: 'Fluency',
  vocabulary: 'Vocabulary',
  grammar: 'Grammar',
  pronunciation: 'Pronunciation',
}

// Part 2 chuẩn IELTS: 1 phút chuẩn bị + tối đa 2 phút nói.
const PART2_PREP_SECONDS = 60
const PART2_SPEAK_SECONDS = 120

function HighlightedTranscript({ text, corrections }) {
  if (!text) return <p className="text-zinc-400 italic text-[15px] m-0">Chưa có bản ghi âm bài nói.</p>
  return <InlineCorrections text={text} corrections={corrections} className="text-zinc-800 text-[15px] leading-relaxed font-normal" />
}

function escapeRegExp(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function renderHighlightedSampleAnswer(text, keyVocabulary) {
  if (!text || typeof text !== 'string') return text || null

  const items = Array.isArray(keyVocabulary)
    ? keyVocabulary
        .map(item => {
          if (!item) return null
          if (typeof item === 'string') {
            const trimmed = item.trim()
            return trimmed ? { phrase: trimmed, meaning: '' } : null
          }
          if (typeof item === 'object') {
            const phrase = String(item.phrase || item.word || '').trim()
            const meaning = String(item.meaning || item.vi || '').trim()
            return phrase ? { phrase, meaning } : null
          }
          return null
        })
        .filter(Boolean)
    : []

  if (items.length === 0) {
    return text
  }

  // Sort by length descending to match longer multi-word phrases first
  const sorted = [...items].sort((a, b) => b.phrase.length - a.phrase.length)
  const meaningMap = new Map()
  const patterns = []

  for (const item of sorted) {
    const lower = item.phrase.toLowerCase()
    if (!meaningMap.has(lower)) {
      meaningMap.set(lower, item.meaning)
      patterns.push(escapeRegExp(item.phrase))
    }
  }

  if (patterns.length === 0) {
    return text
  }

  const regex = new RegExp(`(${patterns.join('|')})`, 'gi')
  const parts = text.split(regex)

  return parts.map((part, idx) => {
    const meaning = meaningMap.get(part.toLowerCase())
    if (meaning !== undefined) {
      return (
        <span
          key={idx}
          className="relative group/vocab inline-block font-semibold text-purple-900 bg-purple-100/90 hover:bg-purple-200/90 px-1.5 py-0.5 mx-0.5 rounded-md border border-purple-300/80 transition-colors cursor-help not-italic select-text"
        >
          <span>{part}</span>
          {meaning && (
            <span
              role="tooltip"
              className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover/vocab:flex flex-col items-center pointer-events-none z-30 transition-all duration-150 animate-in fade-in"
            >
              <span className="px-2.5 py-1 rounded-md bg-slate-900 text-white text-[11px] font-medium shadow-xl max-w-[260px] text-center leading-tight whitespace-normal sm:whitespace-nowrap sm:max-w-none">
                {meaning}
              </span>
              <span className="w-1.5 h-1.5 bg-slate-900 rotate-45 -mt-1 shrink-0" />
            </span>
          )}
        </span>
      )
    }
    return part
  })
}

const sampleAnswerMemoryCache = new Map()
const sampleAnswerInFlight = new Map()

function getSampleAnswerCacheKey(partNumber, questionText, cueCard, originalAnswer) {
  const textToPrompt = (questionText || cueCard || '').trim()
  const origText = (originalAnswer || '').trim()
  return `ielts_spk_sample_v3_${partNumber}_${textToPrompt.slice(0, 60)}_${origText.slice(0, 40)}`
}

function readCachedSampleAnswer(cacheKey) {
  if (!cacheKey) return null
  if (sampleAnswerMemoryCache.has(cacheKey)) {
    return sampleAnswerMemoryCache.get(cacheKey)
  }
  try {
    const cached = localStorage.getItem(cacheKey)
    if (cached) {
      const parsed = JSON.parse(cached)
      if (parsed?.sampleAnswer) {
        sampleAnswerMemoryCache.set(cacheKey, parsed)
        return parsed
      }
    }
  } catch { /* noop */ }
  return null
}

function fetchSpeakingSampleAnswerCached({ questionText, partNumber, cueCard, originalAnswer, force = false }) {
  const textToPrompt = (questionText || cueCard || '').trim()
  const origText = (originalAnswer || '').trim()
  if (!textToPrompt) return Promise.resolve(null)

  const cacheKey = getSampleAnswerCacheKey(partNumber, questionText, cueCard, originalAnswer)
  if (!force) {
    const cached = readCachedSampleAnswer(cacheKey)
    if (cached) return Promise.resolve(cached)
    if (sampleAnswerInFlight.has(cacheKey)) {
      return sampleAnswerInFlight.get(cacheKey)
    }
  }

  const req = Promise.resolve(
    getSpeakingSampleAnswer({ questionText: textToPrompt, partNumber, cueCard, originalAnswer: origText })
  )
    .then(res => {
      if (res?.sampleAnswer) {
        sampleAnswerMemoryCache.set(cacheKey, res)
        try {
          localStorage.setItem(cacheKey, JSON.stringify(res))
        } catch { /* noop */ }
      }
      return res
    })
    .finally(() => {
      if (sampleAnswerInFlight.get(cacheKey) === req) {
        sampleAnswerInFlight.delete(cacheKey)
      }
    })

  sampleAnswerInFlight.set(cacheKey, req)
  return req
}

function collectUnloadedSampleItems(speakingParts, results, transcripts, attemptedKeys = null) {
  const items = []
  const seenKeys = new Set()
  if (!Array.isArray(speakingParts) || !results) return items
  for (const part of speakingParts) {
    const r = results[part.id]
    if (!r) continue
    const partItems = buildSpeakingResultQuestionItems(part, transcripts?.[part.id], r)
    for (const item of partItems) {
      if (item.existingSample?.sampleAnswer) continue
      const textToPrompt = (item.questionText || item.cueCard || '').trim()
      if (!textToPrompt) continue
      const key = getSampleAnswerCacheKey(item.partNumber, item.questionText, item.cueCard, item.originalAnswer)
      if (seenKeys.has(key)) continue
      seenKeys.add(key)
      if (readCachedSampleAnswer(key)) continue
      if (attemptedKeys && attemptedKeys.has(key)) continue
      items.push({ ...item, cacheKey: key })
    }
  }
  return items
}

async function prefetchSpeakingSampleAnswersBatch(items) {
  if (!Array.isArray(items) || items.length === 0) return

  const toWait = []
  const toFetch = []
  for (const item of items) {
    const key = item.cacheKey || getSampleAnswerCacheKey(item.partNumber, item.questionText, item.cueCard, item.originalAnswer)
    if (readCachedSampleAnswer(key)) continue
    if (sampleAnswerInFlight.has(key)) {
      toWait.push(sampleAnswerInFlight.get(key))
    } else {
      toFetch.push({ ...item, cacheKey: key })
    }
  }

  if (toFetch.length > 0) {
    if (typeof getSpeakingSampleAnswersBatch === 'function') {
      const payload = toFetch.map(item => ({
        key: item.cacheKey,
        questionText: (item.questionText || item.cueCard || '').trim(),
        partNumber: item.partNumber,
        cueCard: item.cueCard,
        originalAnswer: (item.originalAnswer || '').trim(),
      }))

      const batchPromise = Promise.resolve(getSpeakingSampleAnswersBatch(payload))
        .then(res => {
          const map = res?.items && typeof res.items === 'object' ? res.items : {}
          for (const item of toFetch) {
            const entry = map[item.cacheKey]
            if (entry?.sampleAnswer) {
              sampleAnswerMemoryCache.set(item.cacheKey, entry)
              try {
                localStorage.setItem(item.cacheKey, JSON.stringify(entry))
              } catch { /* noop */ }
            }
          }
          return map
        })

      for (const item of toFetch) {
        const perKeyPromise = batchPromise
          .then(map => map[item.cacheKey] || null)
          .finally(() => {
            if (sampleAnswerInFlight.get(item.cacheKey) === perKeyPromise) {
              sampleAnswerInFlight.delete(item.cacheKey)
            }
          })
        sampleAnswerInFlight.set(item.cacheKey, perKeyPromise)
        toWait.push(perKeyPromise)
      }
    } else {
      for (const item of toFetch) {
        toWait.push(
          fetchSpeakingSampleAnswerCached({
            questionText: item.questionText,
            partNumber: item.partNumber,
            cueCard: item.cueCard,
            originalAnswer: item.originalAnswer,
          })
        )
      }
    }
  }

  if (toWait.length > 0) {
    await Promise.allSettled(toWait)
  }
}

function buildSpeakingResultQuestionItems(part, rawTranscript, result) {
  let ansArray = rawTranscript
  if (typeof ansArray === 'string') {
    try { ansArray = JSON.parse(ansArray) } catch { /* noop */ }
  }

  let questionsList = []
  if (part.number === 2) {
    const cueCardQ = (part.questions || []).find(q => !q.questionText?.startsWith('##TOPIC##:')) || (part.questions && part.questions[0]) || null
    questionsList = [cueCardQ || { id: null, questionText: 'Phần trả lời Cue Card' }]
  } else if (Array.isArray(part.questions) && part.questions.length > 0) {
    questionsList = [...part.questions]
  } else {
    const count = Array.isArray(ansArray) && ansArray.length > 0 ? ansArray.length : 1
    questionsList = Array.from({ length: count }, (_, i) => ({ id: null, questionText: `Câu hỏi ${i + 1}` }))
  }

  if (Array.isArray(ansArray) && ansArray.length > questionsList.length) {
    for (let i = questionsList.length; i < ansArray.length; i++) {
      questionsList.push({ id: null, questionText: `Câu hỏi ${i + 1}` })
    }
  }

  return questionsList.map((q, idx) => {
    let ans = null
    let ansIdx = -1
    if (Array.isArray(ansArray)) {
      if (q && q.id != null) {
        const foundIdx = ansArray.findIndex(a => a && a.questionId === q.id)
        if (foundIdx >= 0) {
          ans = ansArray[foundIdx]
          ansIdx = foundIdx
        }
      }
      if (!ans && !ansArray.some(a => a && a.questionId != null)) {
        ans = ansArray[idx] || null
        ansIdx = ans ? idx : -1
      }
    } else if (typeof ansArray === 'string' && ansArray.trim()) {
      ans = { text: ansArray, audioUrl: null }
      ansIdx = 0
    }

    let questionTitle = q?.questionText || `Câu hỏi ${idx + 1}`
    if (part.number === 2 && (!q?.questionText || q.questionText.startsWith('##TOPIC##:'))) {
      questionTitle = 'Phần trả lời Cue Card'
    }

    const hasAnswer = Boolean(ans && ((ans.text && ans.text.trim()) || ans.audioUrl))
    return {
      q,
      idx,
      ans,
      ansIdx,
      questionTitle,
      hasAnswer,
      questionText: q?.questionText || questionTitle,
      partNumber: part.number,
      cueCard: part.number === 2 ? part.cueCard : null,
      originalAnswer: hasAnswer ? (ans?.text || '') : null,
      existingSample: result?.suggestedAnswers?.[q?.id] || result?.suggestedAnswers?.[idx] || null,
    }
  })
}

function SpeakingSampleAnswerBlock({ questionText, partNumber, cueCard, originalAnswer, existingSample }) {
  const textToPrompt = (questionText || cueCard || '').trim()
  const origText = (originalAnswer || '').trim()
  const hasOriginal = Boolean(origText)
  const cacheKey = getSampleAnswerCacheKey(partNumber, questionText, cueCard, originalAnswer)

  const [data, setData] = useState(() => {
    if (existingSample?.sampleAnswer) return existingSample
    return readCachedSampleAnswer(cacheKey)
  })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const loadSample = useCallback((force = false) => {
    if (existingSample?.sampleAnswer) {
      setData(existingSample)
      setLoading(false)
      setError(null)
      return
    }
    if (!textToPrompt) return

    if (!force) {
      const cached = readCachedSampleAnswer(cacheKey)
      if (cached) {
        setData(cached)
        setLoading(false)
        setError(null)
        return
      }
    }

    setLoading(true)
    setError(null)
    fetchSpeakingSampleAnswerCached({
      questionText: textToPrompt,
      partNumber,
      cueCard,
      originalAnswer: origText,
      force,
    })
      .then(res => {
        if (!mountedRef.current) return
        setData(res)
      })
      .catch(err => {
        if (!mountedRef.current) return
        setError(err?.response?.data?.message || err?.message || 'Không thể tải câu trả lời gợi ý.')
      })
      .finally(() => {
        if (mountedRef.current) setLoading(false)
      })
  }, [textToPrompt, origText, partNumber, cueCard, existingSample, cacheKey])

  useEffect(() => {
    if (existingSample?.sampleAnswer) {
      setData(existingSample)
      setLoading(false)
      return
    }
    const cached = readCachedSampleAnswer(cacheKey)
    if (cached) {
      setData(cached)
      setLoading(false)
      return
    }
    loadSample(false)
  }, [loadSample, existingSample, cacheKey])

  const toggleAudio = () => {
    if (!data?.sampleAnswer) return
    if (!('speechSynthesis' in window)) return

    if (isPlaying) {
      window.speechSynthesis.cancel()
      setIsPlaying(false)
      return
    }

    window.speechSynthesis.cancel()
    const utter = new SpeechSynthesisUtterance(data.sampleAnswer)
    utter.lang = 'en-US'
    utter.rate = 0.95
    utter.onend = () => setIsPlaying(false)
    utter.onerror = () => setIsPlaying(false)
    setIsPlaying(true)
    window.speechSynthesis.speak(utter)
  }

  useEffect(() => {
    return () => {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel()
      }
    }
  }, [])

  if (loading) {
    return (
      <div data-testid="speaking-sample-loading" className="mt-4 bg-white/90 rounded-xl p-4 border border-indigo-200/80 shadow-xs animate-pulse">
        <div className="flex items-center justify-between mb-3">
          <div className="h-5 w-48 bg-indigo-100 rounded-full" />
          <div className="h-6 w-32 bg-zinc-100 rounded-full" />
        </div>
        <div className="h-4 bg-zinc-200/60 rounded w-full mb-2" />
        <div className="h-4 bg-zinc-200/60 rounded w-5/6 mb-3" />
        <div className="h-3 bg-zinc-100 rounded w-1/2" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="mt-4 bg-white/90 rounded-xl p-3.5 border border-amber-200/80 shadow-xs flex items-center justify-between">
        <span className="text-xs text-amber-700">{error}</span>
        <button
          type="button"
          onClick={() => {
            setError(null)
            loadSample(true)
          }}
          className="text-xs text-indigo-600 font-semibold hover:underline cursor-pointer"
        >
          Thử lại
        </button>
      </div>
    )
  }

  if (!data?.sampleAnswer) return null

  return (
    <div data-testid="speaking-sample-answer-block" className="mt-4 bg-white/95 rounded-xl p-4 sm:p-5 border border-indigo-200/90 shadow-2xs space-y-3">
      {/* Header: Badge & Listen Button */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200/80 text-indigo-700 text-xs font-bold tracking-tight shadow-3xs">
            <BookOpen className="w-3.5 h-3.5 text-indigo-600" />
            {hasOriginal ? 'Gợi ý nâng band · Band 7.5 - 8.0' : 'Gợi ý câu trả lời · Band 7.5 - 8.0'}
          </span>
        </div>
        <button
          type="button"
          onClick={toggleAudio}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer shadow-3xs ${
            isPlaying
              ? 'bg-red-50 text-red-600 border border-red-200 hover:bg-red-100'
              : 'bg-white text-zinc-700 border border-zinc-200 hover:bg-zinc-50 hover:text-indigo-600 hover:border-indigo-200'
          }`}
        >
          {isPlaying ? (
            <>
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Dừng đọc</span>
            </>
          ) : (
            <>
              <Volume2 className="w-3.5 h-3.5 text-indigo-600" />
              <span>Nghe phát âm mẫu</span>
            </>
          )}
        </button>
      </div>

      {/* Sample Answer Text with inline purple highlighted vocabulary */}
      <div className="bg-zinc-50/80 rounded-lg p-3.5 border border-zinc-200/60">
        <p className="text-[14px] sm:text-[15px] leading-relaxed text-zinc-800 font-normal m-0 italic select-text">
          "{renderHighlightedSampleAnswer(String(data.sampleAnswer || '').replace(/^["“]\s*/, '').replace(/\s*["”]$/, ''), data.keyVocabulary)}"
        </p>
      </div>
    </div>
  )
}





function getScoreColorClass(scoreStr, isSolid = false) {
  const score = parseFloat(scoreStr);
  if (isNaN(score)) return isSolid ? 'bg-zinc-200 text-zinc-700' : 'bg-zinc-50 text-zinc-800 border-zinc-200';
  if (score >= 8.0) return isSolid ? 'bg-purple-400 text-purple-950' : 'bg-purple-50 text-purple-800 border-purple-200';
  if (score >= 7.0) return isSolid ? 'bg-emerald-400 text-emerald-950' : 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (score >= 5.5) return isSolid ? 'bg-amber-400 text-amber-950' : 'bg-amber-50 text-amber-800 border-amber-200';
  return isSolid ? 'bg-zinc-300 text-zinc-800' : 'bg-zinc-50 text-zinc-800 border-zinc-300';
}

const getHeroCircleClass = (scoreStr) => {
  const s = parseFloat(scoreStr)
  if (isNaN(s)) return 'bg-zinc-300 text-zinc-700'
  if (s >= 8.0) return 'bg-fuchsia-500 text-white'
  if (s >= 7.0) return 'bg-emerald-500 text-white'
  if (s >= 5.5) return 'bg-[#F59E0B] text-zinc-950'
  if (s >= 4.0) return 'bg-amber-300 text-amber-950'
  return 'bg-zinc-300 text-zinc-700'
}

const getHeroBadgeClass = (scoreStr) => {
  const s = parseFloat(scoreStr)
  if (isNaN(s)) return 'bg-zinc-200 text-zinc-700'
  if (s >= 8.0) return 'bg-fuchsia-200 text-fuchsia-950'
  if (s >= 7.0) return 'bg-emerald-200 text-emerald-950'
  if (s >= 5.5) return 'bg-[#FCD34D] text-zinc-950'
  if (s >= 4.0) return 'bg-amber-200 text-amber-950'
  return 'bg-zinc-200 text-zinc-700'
}

function roundIeltsScore(score) {
  const num = parseFloat(score);
  if (isNaN(num)) return score;
  const whole = Math.floor(num);
  const fraction = num - whole;
  if (fraction >= 0.75) return (whole + 1).toFixed(1);
  if (fraction >= 0.25) return (whole + 0.5).toFixed(1);
  return whole.toFixed(1);
}

function bandNum(value) {
  const n = parseFloat(value)
  return Number.isFinite(n) ? n : 0
}

// Cache thời lượng chuẩn cho các file WebM do MediaRecorder tạo (thường báo duration = Infinity)
const decodedAudioDurationCache = new Map()
let activeSpeakingAudioEl = null

async function resolveWebmDuration(src) {
  if (!src || typeof fetch !== 'function' || typeof window === 'undefined') return 0
  if (decodedAudioDurationCache.has(src)) {
    return decodedAudioDurationCache.get(src)
  }
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext
  const AudioCtx = window.AudioContext || window.webkitAudioContext
  if (!OfflineCtx && !AudioCtx) return 0

  try {
    const res = await fetch(src)
    if (!res.ok) return 0
    const arrayBuffer = await res.arrayBuffer()
    let dur = 0
    if (OfflineCtx) {
      const ctx = new OfflineCtx(1, 1, 44100)
      const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0))
      dur = Number.isFinite(decoded?.duration) && decoded.duration > 0 ? decoded.duration : 0
    } else if (AudioCtx) {
      const ctx = new AudioCtx()
      try {
        const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0))
        dur = Number.isFinite(decoded?.duration) && decoded.duration > 0 ? decoded.duration : 0
      } finally {
        ctx.close().catch(() => {})
      }
    }
    if (dur > 0) {
      decodedAudioDurationCache.set(src, dur)
    }
    return dur
  } catch {
    return 0
  }
}

function CustomAudioPlayer({ src }) {
  const audioRef = useRef(null)
  const trackRef = useRef(null)
  const fillRef = useRef(null)
  const thumbRef = useRef(null)
  const durationRef = useRef(0)
  const progressPctRef = useRef(0)
  const lastDisplaySecRef = useRef(-1)
  const isSeekingRef = useRef(false)
  const isMountedRef = useRef(true)
  const currentSrcRef = useRef(src)
  currentSrcRef.current = src

  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playbackError, setPlaybackError] = useState('')

  const applyVisualProgress = useCallback((pct) => {
    const clamped = Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 0))
    progressPctRef.current = clamped
    if (fillRef.current) {
      fillRef.current.style.width = `${clamped}%`
    }
    if (thumbRef.current) {
      thumbRef.current.style.left = `${clamped}%`
    }
  }, [])

  const getEffectiveDuration = useCallback((audio) => {
    if (!audio) return durationRef.current || 0
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      return audio.duration
    }
    if (durationRef.current > 0) {
      return durationRef.current
    }
    try {
      if (audio.seekable && audio.seekable.length > 0) {
        const end = audio.seekable.end(audio.seekable.length - 1)
        if (Number.isFinite(end) && end > 0) return end
      }
      if (audio.buffered && audio.buffered.length > 0) {
        const end = audio.buffered.end(audio.buffered.length - 1)
        if (Number.isFinite(end) && end > 0) return end
      }
    } catch { /* noop */ }
    return 0
  }, [])

  const syncFromAudio = useCallback(() => {
    const audio = audioRef.current
    if (!audio || isSeekingRef.current) return
    const time = Number.isFinite(audio.currentTime) ? audio.currentTime : 0
    const dur = getEffectiveDuration(audio)
    if (dur > 0 && Math.abs(dur - durationRef.current) > 0.05) {
      durationRef.current = dur
      setDuration(dur)
    }
    if (dur > 0) {
      applyVisualProgress((time / dur) * 100)
    }
    const floored = Math.floor(time)
    if (floored !== lastDisplaySecRef.current) {
      lastDisplaySecRef.current = floored
      setCurrentTime(time)
    }
  }, [applyVisualProgress, getEffectiveDuration])

  // Reset khi đổi src
  useEffect(() => {
    durationRef.current = 0
    lastDisplaySecRef.current = -1
    isSeekingRef.current = false
    setIsPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    setPlaybackError('')
    applyVisualProgress(0)

    const cachedDur = decodedAudioDurationCache.get(src)
    if (cachedDur > 0) {
      durationRef.current = cachedDur
      setDuration(cachedDur)
    }
  }, [src, applyVisualProgress])

  // Cleanup active audio reference khi unmount
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      if (audioRef.current && activeSpeakingAudioEl === audioRef.current) {
        activeSpeakingAudioEl = null
      }
    }
  }, [])

  // Vòng lặp 60fps giúp thanh chạy mượt theo đúng currentTime thay vì nhảy giật mỗi 250ms của timeupdate
  useEffect(() => {
    if (!isPlaying) return
    let rafId = null
    const tick = () => {
      syncFromAudio()
      const audio = audioRef.current
      if (audio && !audio.paused && !audio.ended) {
        rafId = requestAnimationFrame(tick)
      }
    }
    rafId = requestAnimationFrame(tick)
    return () => {
      if (rafId != null) cancelAnimationFrame(rafId)
    }
  }, [isPlaying, syncFromAudio])

  const togglePlay = async () => {
    const audio = audioRef.current
    if (!audio) return
    if (isPlaying) {
      audio.pause()
    } else {
      setPlaybackError('')
      if (activeSpeakingAudioEl && activeSpeakingAudioEl !== audio) {
        try { activeSpeakingAudioEl.pause() } catch { /* noop */ }
      }
      activeSpeakingAudioEl = audio
      try {
        await audio.play()
      } catch {
        setIsPlaying(false)
        setPlaybackError('Không thể phát bản ghi âm. Hãy thử tải lại trang.')
      }
    }
  }

  const resolveDurationIfMissing = useCallback(() => {
    const audio = audioRef.current
    if (!audio) return
    const dur = audio.duration
    if (Number.isFinite(dur) && dur > 0) {
      durationRef.current = dur
      setDuration(dur)
      return
    }
    if (durationRef.current > 0) return
    // WebM ghi âm từ MediaRecorder thường trả duration = Infinity -> giải mã thời lượng chuẩn không cần seek
    const targetSrc = src
    resolveWebmDuration(targetSrc).then((resolvedDur) => {
      if (!isMountedRef.current || currentSrcRef.current !== targetSrc || !(resolvedDur > 0)) return
      if (!audioRef.current || (Number.isFinite(audioRef.current.duration) && audioRef.current.duration > 0)) return
      durationRef.current = resolvedDur
      setDuration(resolvedDur)
      const time = Number.isFinite(audioRef.current.currentTime) ? audioRef.current.currentTime : 0
      applyVisualProgress((time / resolvedDur) * 100)
    })
  }, [src, applyVisualProgress])

  const handleLoadedMetadata = () => {
    resolveDurationIfMissing()
  }

  const seekToClientX = (clientX, commitToAudio = true) => {
    const audio = audioRef.current
    const track = trackRef.current
    const dur = getEffectiveDuration(audio)
    if (!audio || !track || !(dur > 0)) return
    const bounds = track.getBoundingClientRect()
    if (!bounds.width) return
    const percent = Math.max(0, Math.min(1, (clientX - bounds.left) / bounds.width))
    const newTime = percent * dur
    applyVisualProgress(percent * 100)
    lastDisplaySecRef.current = Math.floor(newTime)
    setCurrentTime(newTime)
    if (commitToAudio) {
      try {
        audio.currentTime = newTime
      } catch { /* noop */ }
    }
  }

  const handlePointerDown = (e) => {
    const dur = getEffectiveDuration(audioRef.current)
    if (!(dur > 0)) return
    isSeekingRef.current = true
    if (typeof e.currentTarget.setPointerCapture === 'function' && e.pointerId != null) {
      try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* noop */ }
    }
    seekToClientX(e.clientX, true)
  }

  const handlePointerMove = (e) => {
    if (!isSeekingRef.current) return
    seekToClientX(e.clientX, false)
  }

  const handlePointerUp = (e) => {
    if (!isSeekingRef.current) return
    seekToClientX(e.clientX, true)
    isSeekingRef.current = false
  }

  const handleSeekClick = (e) => {
    if (isSeekingRef.current) return
    seekToClientX(e.clientX, true)
  }

  const handlePlay = () => {
    const audio = audioRef.current
    if (audio) {
      if (activeSpeakingAudioEl && activeSpeakingAudioEl !== audio) {
        try { activeSpeakingAudioEl.pause() } catch { /* noop */ }
      }
      activeSpeakingAudioEl = audio
      const dur = getEffectiveDuration(audio)
      const time = Number.isFinite(audio.currentTime) ? audio.currentTime : 0
      if (dur > 0) {
        applyVisualProgress((time / dur) * 100)
      } else {
        if (time === 0) applyVisualProgress(0)
        resolveDurationIfMissing()
      }
      lastDisplaySecRef.current = Math.floor(time)
      setCurrentTime(time)
    }
    setIsPlaying(true)
    setPlaybackError('')
  }

  const handleEnded = () => {
    const audio = audioRef.current
    setIsPlaying(false)
    const finalDur = audio && Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : Math.max(durationRef.current, audio && Number.isFinite(audio.currentTime) ? audio.currentTime : 0)
    if (finalDur > 0) {
      durationRef.current = finalDur
      setDuration(finalDur)
      lastDisplaySecRef.current = Math.floor(finalDur)
      setCurrentTime(finalDur)
    }
    applyVisualProgress(100)
  }

  const handleAudioError = () => {
    setIsPlaying(false)
    setPlaybackError('Không tải được bản ghi âm. Tệp có thể đã bị xóa hoặc không còn truy cập được.')
  }

  const formatTime = (time) => {
    if (isNaN(time) || !isFinite(time) || time < 0) return '0:00'
    const total = Math.floor(time)
    const m = Math.floor(total / 60)
    const s = total % 60
    return m + ':' + s.toString().padStart(2, '0')
  }

  return (
    <div className="flex items-center gap-3 w-full">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onTimeUpdate={syncFromAudio}
        onEnded={handleEnded}
        onLoadedMetadata={handleLoadedMetadata}
        onDurationChange={handleLoadedMetadata}
        onCanPlay={syncFromAudio}
        onPlay={handlePlay}
        onPause={() => { setIsPlaying(false); syncFromAudio() }}
        onError={handleAudioError}
      />
      <button onClick={togglePlay} aria-label={isPlaying ? 'Tạm dừng bản ghi âm' : 'Phát bản ghi âm'} className="w-10 h-10 shrink-0 flex items-center justify-center rounded-full border-2 border-teal-400 text-teal-500 bg-white shadow-sm hover:bg-teal-50 transition-colors cursor-pointer">
        {isPlaying ? <Pause className="w-5 h-5" fill="currentColor" /> : <Play className="w-5 h-5 ml-1" fill="currentColor" />}
      </button>
      <div
        ref={trackRef}
        className={`flex-1 h-2 bg-teal-100 rounded-full relative touch-none select-none ${duration > 0 ? 'cursor-pointer' : 'cursor-default'}`}
        onClick={handleSeekClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div ref={fillRef} data-testid="audio-progress-fill" className="absolute left-0 top-0 bottom-0 bg-teal-400 rounded-full will-change-[width]" style={{ width: `${progressPctRef.current}%` }} />
        <div ref={thumbRef} data-testid="audio-progress-thumb" className="absolute w-3 h-3 bg-white border-2 border-teal-400 rounded-full top-1/2 -translate-y-1/2 -ml-1.5 will-change-[left]" style={{ left: `${progressPctRef.current}%` }} />
      </div>
      <div className="text-xs font-mono tabular-nums text-zinc-500 font-medium whitespace-nowrap">
        {formatTime(currentTime)} / {formatTime(duration)}
      </div>
      {playbackError && <span role="alert" className="text-[11px] text-red-600 leading-tight">{playbackError}</span>}
    </div>
  )
}

function SpeakingResultQuestionCard({
  q,
  idx,
  ans,
  ansIdx,
  r,
  part,
  questionTitle,
  hasAnswer,
  isGraded,
  questionScore,
  qFluency,
  qVocab,
  qGrammar,
  qPron,
}) {
  const [isExpanded, setIsExpanded] = useState(false)

  return (
    <div className="mb-8 last:mb-2">
      {/* Title */}
      <h4 className="text-[15px] font-medium text-zinc-600 mb-3 flex items-start gap-2">
        <span className="w-5 h-5 flex items-center justify-center rounded-full border-2 border-zinc-400 text-zinc-500 text-[11px] font-bold shrink-0 mt-0.5">
          ?
        </span>
        {questionTitle}
      </h4>

      <div className="bg-[#E9EDFF] rounded-2xl p-5 md:p-6 shadow-sm border border-indigo-100/50">
        <div className="flex flex-col md:flex-row md:items-start gap-4 mb-4">
          <div className="flex-1 mt-1">
            {ans?.audioUrl ? (
              <CustomAudioPlayer src={ans.audioUrl.startsWith('/') ? `${BACKEND_URL}${ans.audioUrl}` : ans.audioUrl} />
            ) : (
              <div className="flex items-center gap-3 w-full opacity-60">
                <button disabled className="w-10 h-10 shrink-0 flex items-center justify-center rounded-full border-2 border-zinc-200 text-zinc-300 bg-zinc-50 cursor-not-allowed">
                  <Play className="w-5 h-5 ml-0.5" fill="currentColor" />
                </button>
                <div className="flex-1 h-2 bg-zinc-200/60 rounded-full" />
                <span className="text-xs font-mono text-zinc-400 whitespace-nowrap">0:00 / 0:00</span>
              </div>
            )}
          </div>
          <div className="flex items-start gap-4">
            <div className={"w-14 h-14 rounded-full flex items-center justify-center font-bold text-xl shadow-md border-2 border-white/50 shrink-0 " + getScoreColorClass(questionScore, true)}>
              {questionScore}
            </div>
          </div>
        </div>

        <div className="text-[15px] leading-relaxed text-zinc-700 font-medium mb-5 bg-white/40 p-4 rounded-xl border border-white/50">
          <HighlightedTranscript
            text={ans?.text || ''}
            corrections={ansIdx >= 0 ? (r.corrections || []).filter(c => c.answer === ansIdx) : []}
          />
        </div>

        {/* Row 4 criteria pill badges on left + Toggle V button on right */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className={"px-3 py-1 rounded-full text-[11px] font-bold shadow-sm " + getScoreColorClass(qFluency, true)}>Trôi chảy: {qFluency}</span>
            <span className={"px-3 py-1 rounded-full text-[11px] font-bold shadow-sm " + getScoreColorClass(qVocab, true)}>Từ vựng: {qVocab}</span>
            <span className={"px-3 py-1 rounded-full text-[11px] font-bold shadow-sm " + getScoreColorClass(qGrammar, true)}>Ngữ pháp: {qGrammar}</span>
            <span className={"px-3 py-1 rounded-full text-[11px] font-bold shadow-sm " + getScoreColorClass(qPron, true)}>Phát âm: {qPron}</span>
          </div>

          {/* Toggle V button (trỏ xuống dưới) + Tooltip "Cải thiện câu này" */}
          <div className="relative group shrink-0">
            <button
              type="button"
              onClick={() => setIsExpanded(prev => !prev)}
              aria-label="Cải thiện câu này"
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-white flex items-center justify-center transition-all cursor-pointer shadow-3xs ${
                isExpanded
                  ? 'border-2 border-purple-600 text-purple-600 bg-purple-50/40 shadow-xs'
                  : 'border border-slate-300 text-slate-400 hover:border-purple-600 hover:text-purple-600 hover:shadow-xs'
              }`}
            >
              <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`} />
            </button>

            {/* Tooltip khi di chuột vào - căn giữa chuẩn trực tiếp dưới nút */}
            <div className="absolute left-1/2 -translate-x-1/2 top-full mt-2 hidden group-hover:flex flex-col items-center pointer-events-none z-30">
              <span className="w-2 h-2 bg-slate-900 rotate-45 -mb-1 shrink-0" />
              <span className="px-2.5 py-1 rounded-md bg-slate-900 text-white text-[11px] font-medium shadow-lg whitespace-nowrap">
                {isExpanded ? 'Thu gọn gợi ý' : 'Cải thiện câu này'}
              </span>
            </div>
          </div>
        </div>

        {/* AI Suggested / Upgraded Answer Block (thả xuống khi bấm nút) */}
        {isExpanded && (
          <div className="pt-1 transition-all duration-200">
            <SpeakingSampleAnswerBlock
              questionText={q?.questionText || questionTitle}
              partNumber={part.number}
              cueCard={part.number === 2 ? part.cueCard : null}
              originalAnswer={hasAnswer ? (ans?.text || '') : null}
              existingSample={r?.suggestedAnswers?.[q?.id] || r?.suggestedAnswers?.[idx]}
              staggerIndex={idx}
            />
          </div>
        )}
      </div>
    </div>
  )
}

export default function SpeakingExam() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const previewMode = searchParams.get('preview') === 'true'
  const resumeMode = searchParams.get('resume') === 'true'
  const viewResultMode = searchParams.get('viewResult') === 'true'
  const viewAttemptId = viewResultMode ? searchParams.get('attemptId') : null
  const viewFinishedAt = viewResultMode ? searchParams.get('finishedAt') : null
  const { user } = useAuth()
  const userId = user?.id || user?._id || null
  const { showToast } = useToast()

  const [exam, setExam] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [phase, setPhase] = useState('exam')
  const [activePart, setActivePart] = useState(0)


  const [transcripts, setTranscripts] = useState({}) // { partId: text }
  const [results, setResults] = useState({})         // { partId: result }
  const [, setSamplesReadyTick] = useState(0)
  const attemptedSampleKeysRef = useRef(new Set())

  const hasAutoAdvancedRef = useRef(false)
  // Auto-advance to first unfinished part on load
  useEffect(() => {
    if (!hasAutoAdvancedRef.current && exam?.speakingParts && Object.keys(results || {}).length > 0) {
      const firstUnfinished = exam.speakingParts.findIndex(p => !(p.id in results))
      if (firstUnfinished !== -1 && activePart === 0) {
        hasAutoAdvancedRef.current = true
        setActivePart(firstUnfinished)
      }
    }
  }, [exam, results, activePart])
  const [submittedPartIds, setSubmittedPartIds] = useState([]) // part đã nộp (kể cả phiên trước)
  const [submittingPartIds, setSubmittingPartIds] = useState({}) // { [partId]: true } đang nộp / đang chờ AI chấm
  const submittingPartIdsRef = useRef({})
  const [pendingSubmits, setPendingSubmits] = useState({}) // { [partId]: { part, wasRecording } } đã bấm nộp 1 lần, đang chờ ghi âm/Whisper xong để gửi
  const pendingSubmitsRef = useRef({})
  // Map theo partId — { [partId]: { error, answerId } }. Khác biệt object đơn cũ:
  // hỗ trợ NHIỀU part lỗi cùng lúc (vd. cả 3 part cùng lỗi model Groq).
  const [gradingErrors, setGradingErrors] = useState({})
  const [retryingPart, setRetryingPart] = useState(null)
  const [hasPastResults, setHasPastResults] = useState(false)
  const [confirmResubmitId, setConfirmResubmitId] = useState(null) // partId đang chờ xác nhận "Nộp lại"
  const [fullTestStatus, setFullTestStatus] = useState(null)
  const [playingPartId, setPlayingPartId] = useState(null)
  const pollTimersRef = useRef(new Map())
  const transcriptsRef = useRef(transcripts)
  transcriptsRef.current = transcripts

  const [activeQuestionIndex, setActiveQuestionIndex] = useState(0)
  const [turnState, setTurnState] = useState('idle') // 'idle' | 'ai_speaking' | 'user_preparing' | 'user_speaking'
  const [showQuestion, setShowQuestion] = useState(false)
  const [playingAudioId, setPlayingAudioId] = useState(null)
  const ttsAudioRef = useRef(null)
  // Cache preload audio câu hỏi vào RAM (Blob URL + Audio element) để khi chuyển câu
  // giám khảo AI đọc ngay lập tức (~0ms độ trễ mạng) thay vì đợi tải MP3 từng câu.
  const preloadedAudioRef = useRef(new Map())

  useEffect(() => {
    const parts = exam?.speakingParts
    if (!parts || typeof window === 'undefined' || typeof fetch !== 'function' || typeof URL?.createObjectURL !== 'function') return

    let cancelled = false
    const urls = new Set()
    for (const part of parts) {
      if (part?.introAudioUrl) {
        urls.add(part.introAudioUrl.startsWith('/') ? `${BACKEND_URL}${part.introAudioUrl}` : part.introAudioUrl)
      }
      for (const q of part?.questions || []) {
        if (q?.audioUrl) {
          urls.add(q.audioUrl.startsWith('/') ? `${BACKEND_URL}${q.audioUrl}` : q.audioUrl)
        }
      }
    }

    const createdBlobUrls = []
    for (const resolvedUrl of urls) {
      if (preloadedAudioRef.current.has(resolvedUrl)) continue
      fetch(resolvedUrl)
        .then(res => (res.ok ? res.blob() : null))
        .then(blob => {
          if (cancelled || !blob) return
          const blobUrl = URL.createObjectURL(blob)
          createdBlobUrls.push(blobUrl)
          const preAudio = new Audio(blobUrl)
          preAudio.preload = 'auto'
          try { preAudio.load() } catch { /* noop */ }
          preloadedAudioRef.current.set(resolvedUrl, { blobUrl, audio: preAudio })
        })
        .catch(() => { /* fallback sang tải trực tiếp lúc phát */ })
    }

    return () => {
      cancelled = true
      for (const blobUrl of createdBlobUrls) {
        try { URL.revokeObjectURL(blobUrl) } catch { /* noop */ }
      }
      for (const [k, v] of preloadedAudioRef.current.entries()) {
        if (createdBlobUrls.includes(v.blobUrl)) {
          preloadedAudioRef.current.delete(k)
        }
      }
    }
  }, [exam])

  const playTTS = useCallback((url, id, onEnded = null, fallbackText = '') => {
    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause()
      ttsAudioRef.current = null
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }

    let settled = false
    let fallbackStarted = false
    const finish = () => {
      if (settled) return
      settled = true
      setPlayingAudioId(null)
      if (onEnded) onEnded()
    }

    const speakFallback = () => {
      if (fallbackStarted || settled) return
      fallbackStarted = true
      const text = String(fallbackText || '').trim()
      if (!text || typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
        finish()
        return
      }
      try {
        const utter = new SpeechSynthesisUtterance(text)
        utter.lang = 'en-GB'
        utter.rate = 0.96
        setPlayingAudioId(id)
        utter.onend = finish
        utter.onerror = finish
        window.speechSynthesis.speak(utter)
      } catch {
        finish()
      }
    }

    if (!url) {
      speakFallback()
      return
    }

    const resolvedUrl = url.startsWith('/') ? `${BACKEND_URL}${url}` : url
    const cached = preloadedAudioRef.current.get(resolvedUrl)
    const audio = cached?.audio || new Audio(cached?.blobUrl || resolvedUrl)
    try { audio.currentTime = 0 } catch { /* noop */ }
    ttsAudioRef.current = audio
    setPlayingAudioId(id)
    audio.onended = finish
    audio.onerror = () => {
      ttsAudioRef.current = null
      speakFallback()
    }
    audio.play().catch(e => {
      console.error('Audio play error:', e)
      ttsAudioRef.current = null
      speakFallback()
    })
  }, [])

  // Cleanup TTS on unmount or part change
  useEffect(() => {
    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause()
      ttsAudioRef.current = null
      setPlayingAudioId(null)
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
    setActiveQuestionIndex(0)
    setTurnState('idle')
  }, [activePart])

  // ── Layout mobile ──────────────────────────────────────────────────────────
  // isMobile: cùng pattern resize listener + breakpoint 768 với ReadingExam.
  // mobileView: CHỈ dùng cho toggle 2 panel trên mobile. Tách biệt HOÀN TOÀN khỏi
  // activePart — chuyển view KHÔNG nằm trong deps của useEffect(forceCleanupAll,
  // [activePart]), nên xem lại câu hỏi giữa lúc ghi âm không làm dừng/mất bản ghi.
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < 768)
  const [mobileView, setMobileView] = useState('questions') // 'questions' | 'recording'
  useEffect(() => {
    const handler = () => setIsMobile(window.innerWidth < 768)
    window.addEventListener('resize', handler)
    return () => window.removeEventListener('resize', handler)
  }, [])

  const speakingParts = exam?.speakingParts || []
  const allSubmitted = speakingParts.length > 0 && speakingParts.every(p => results[p.id])
  const isPartDone = (pid) => !!results[pid]
  const isPartBusy = (pid) => Boolean(pendingSubmits[pid] || submittingPartIds[pid])

  const [lastSavedAt, setLastSavedAt] = useState(null) // mốc lưu nháp gần nhất — cho indicator header

  useEffect(() => {
    const timers = pollTimersRef.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }, [])

  // ── Autosave draft ─────────────────────────────────────────────────────────
  // MỘT interval sống suốt phiên (deps [phase, previewMode, id]). KHÔNG đưa
  // transcripts/submittedPartIds/user vào deps — đổi liên tục khi ghi âm → interval
  // bị reset, không bao giờ fire. Đọc state mới nhất qua ref. persistDraftNow() còn
  // được useExitGuard gọi ngay tại mọi điểm thoát bài (onBeforeExit).
  const autosaveRef = useRef(null)
  useEffect(() => {
    autosaveRef.current = {
      transcripts, submittedPartIds,
      userId: user ? (user.id || user._id) : null,
      blocked: viewResultMode || allSubmitted,
      exam,
    }
  })
  const persistDraftNow = useCallback(() => {
    const { transcripts, submittedPartIds, userId, blocked, exam: curExam } = autosaveRef.current
    if (!userId || !id || blocked) return
    const data = { transcripts, submittedPartIds }
    // P3-2: đừng để data rỗng ghi đè một draft cũ không rỗng
    if (isDataEmpty(data)) {
      const existing = loadDraft(userId, id, 'speaking')
      if (existing && !isDataEmpty(existing.data)) {
        existing.savedAt = new Date().toISOString()
        try {
          localStorage.setItem(`ielts_draft_${userId}_${id}_speaking`, JSON.stringify(existing))
          setLastSavedAt(new Date())
        } catch {}
        return
      }
    }
    const examTitle = formatExamDisplayTitle(curExam, 'speaking') || 'IELTS Speaking'
    saveDraft({
      userId,
      examId: id,
      skillType: 'speaking',
      data,
      timeRemaining: null,
      examTitle,
      totalQuestions: 3,
    })
    setLastSavedAt(new Date())
  }, [id])
  useEffect(() => {
    if (phase !== 'exam' || previewMode) return
    const interval = setInterval(persistDraftNow, 30000)
    return () => clearInterval(interval)
  }, [phase, previewMode, id, persistDraftNow])

  const exitPath = exam?.seriesId ? `/full-test/${exam.seriesId}?book=${exam.bookNumber}` : '/speaking-samples'
  const isResultView = Boolean(
    viewResultMode ||
    (speakingParts.length > 0 && speakingParts.every(p => results[p.id])) ||
    (viewAttemptId && speakingParts.some(p => results[p.id]))
  )

  // Cảnh báo trình duyệt (beforeunload) khi thí sinh đóng tab/F5 trong lúc làm bài
  useEffect(() => {
    if (phase !== 'exam' || previewMode || allSubmitted || isResultView) return
    const handleBeforeUnload = (e) => {
      persistDraftNow()
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [phase, previewMode, allSubmitted, isResultView, persistDraftNow])

  const { showModal: showExitModal, stay: stayInExam, leave: leaveExam } = useBrowserHistoryGuard(
    phase === 'exam' && !previewMode && !allSubmitted && !isResultView,
    persistDraftNow,
    exitPath
  )

  // Nộp + chấm xong hết → xoá draft
  useEffect(() => {
    if (!allSubmitted) return
    if (userId && id) clearDraft(userId, id, 'speaking')
  }, [allSubmitted, userId, id])

  // ── Centralized Speech Recording Hook ──────────────────────────────────────
  const {
    isRecording,
    isTranscribing,
    pendingTranscribingParts,
    useFallback,
    interimText,
    transcribeError,
    audioLevels,
    recordingSeconds,
    recordingAudioUrl,
    startRecording,
    stopRecording,
    cancelRecording,
    forceCleanupAll,
    pauseRecording,
    resumeRecording
  } = useSpeechRecording(transcripts, setTranscripts)

  // ── Audio playback state for "nghe lại" feature ──────────────────────────
  const [isPlayingAudio, setIsPlayingAudio] = useState(false)
  const audioRef = useRef(null)

  // Format mm:ss from seconds
  const formatTime = (secs) => {
    const m = Math.floor(secs / 60).toString().padStart(2, '0')
    const s = (secs % 60).toString().padStart(2, '0')
    return `${m}:${s}`
  }

  // ── State Machine Logic ──────────────────────────────────────────────────
  const [prepSecondsLeft, setPrepSecondsLeft] = useState(PART2_PREP_SECONDS)
  
  const getSpeakSecondsLimit = useCallback((partNum) => {
    if (partNum === 1) return 40
    if (partNum === 2) return 120
    if (partNum === 3) return 45
    return 60
  }, [])

  const onAiAudioEnded = useCallback(() => {
    const p = exam?.speakingParts?.[activePart]
    if (!p) return
    if (p.number === 2 && activeQuestionIndex === 0) { // Prep time after intro
      setTurnState('user_preparing')
      setPrepSecondsLeft(PART2_PREP_SECONDS)
    } else {
      setTurnState('user_speaking')
      startRecording(p.id, p.questions[activeQuestionIndex]?.id)
    }
  }, [exam, activePart, activeQuestionIndex, startRecording])

  const isRecordingRef = useRef(false)
  useEffect(() => {
    isRecordingRef.current = isRecording
  }, [isRecording])

  useEffect(() => {
    if (transcribeError) {
      showToast(transcribeError, 'error')
    }
  }, [transcribeError, showToast])

  const startInterview = useCallback(() => {
    const p = exam?.speakingParts?.[activePart]
    if (!p) return
    setTranscripts(prev => ({ ...prev, [p.id]: [] }))
    setActiveQuestionIndex(0)

    if (p.number === 2) {
      setTurnState('user_preparing')
      setPrepSecondsLeft(PART2_PREP_SECONDS)
      if (p.introAudioUrl || p.introTtsScript) {
        playTTS(p.introAudioUrl, `intro-${p.id}`, null, p.introTtsScript)
      }
    } else {
      setTurnState('ai_speaking')
      const currentQ = p.questions[0]
      if (currentQ?.audioUrl || currentQ?.ttsScript || currentQ?.questionText) {
        playTTS(currentQ.audioUrl, `q-${currentQ.id}`, onAiAudioEnded, currentQ.ttsScript || currentQ.questionText)
      } else {
        onAiAudioEnded()
      }
    }
  }, [exam, activePart, playTTS, onAiAudioEnded])

  const handleNextQuestion = useCallback(() => {
    const p = exam?.speakingParts?.[activePart]
    if (!p) return
    if (activeQuestionIndex < p.questions.length - 1) {
      stopRecording()
      const nextIndex = activeQuestionIndex + 1
      setActiveQuestionIndex(nextIndex)
      setTurnState('ai_speaking')
      const nextQ = p.questions[nextIndex]
      if (nextQ?.audioUrl || nextQ?.ttsScript || nextQ?.questionText) {
        playTTS(nextQ.audioUrl, `q-${nextQ.id}`, onAiAudioEnded, nextQ.ttsScript || nextQ.questionText)
      } else {
        onAiAudioEnded()
      }
    } else {
      setTurnState('completed')
      stopRecording()
    }
  }, [exam, activePart, activeQuestionIndex, stopRecording, playTTS, onAiAudioEnded])

  const handlePart2SubmitRef = useRef(null)
  const handlePart2Submit = useCallback(() => {
    handlePart2SubmitRef.current?.()
  }, [])

  const skipPrep = useCallback(() => {
    setTurnState('user_speaking')
    const p = exam?.speakingParts?.[activePart]
    if (p) {
      startRecording(p.id, p.questions[0]?.id)
    }
  }, [exam, activePart, startRecording])

  const handleTogglePlayback = useCallback(() => {
    if (!audioRef.current) return
    if (isPlayingAudio) {
      audioRef.current.pause()
    } else {
      audioRef.current.play()
    }
  }, [isPlayingAudio])

  const loadExam = useCallback(() => {
    setLoading(true)
    setError(null)
    Promise.all([
      getSpeakingExam(id),
      // Tầng 4: khôi phục kết quả đã chấm từ server — độc lập với resume draft,
      // gọi vô điều kiện. Lỗi ở đây KHÔNG được làm hỏng việc load đề.
      getSpeakingMyResults(id, viewAttemptId).catch(() => []),
    ])
      .then(([data, myResults]) => {
        if (data && data.speakingParts) {
          data.speakingParts = data.speakingParts.map(p => ({
            ...p,
            questions: (p.questions || []).filter(q => !q.questionText?.startsWith('##TOPIC##:'))
          }))
        }
        setExam(data)
        
        // ── Resume draft cục bộ (logic cũ, dùng functional update để không
        //    clobber phần state mà nhánh khôi phục vừa set) ─────────────────
        let draftTranscripts = null
        let draftIds = []
        let activeDraft = false
        if (userId) {
          const draft = loadDraft(userId, id, 'speaking')
          // Cho phép tự động load draft kể cả không có ?resume=true
          if (draft) {
            draftTranscripts = draft.data?.transcripts || {}
            draftIds = Array.isArray(draft.data?.submittedPartIds) ? draft.data.submittedPartIds : []
            activeDraft = true
            setTranscripts(prev => ({ ...prev, ...draftTranscripts }))
            setSubmittedPartIds(prev => Array.from(new Set([...prev, ...draftIds])))
            if (draft.savedAt) setLastSavedAt(new Date(draft.savedAt))
          } else if (!viewResultMode && !previewMode) {
            const examTitle = formatExamDisplayTitle(data, 'speaking') || 'IELTS Speaking'
            saveDraft({
              userId,
              examId: id,
              skillType: 'speaking',
              data: { transcripts: {}, submittedPartIds: [] },
              examTitle,
              totalQuestions: 3,
            })
            setLastSavedAt(new Date())
          }
        }

        // ── Khôi phục kết quả đã chấm (status 'graded') ─────────────────────
        // NẾU có draft đang dang dở (hoặc vừa bấm Làm lại), CHỈ khôi phục
        // kết quả của những part thuộc attempt hiện tại (nằm trong draft).
        const restoredResults = {}
        const restoredTranscripts = {}
        const restoredIds = []
        const restoredErrors = {}
        if (Array.isArray(myResults)) {
          if (myResults.length > 0) setHasPastResults(true)
          for (const entry of myResults) {
            if (!entry || entry.partId == null) continue
            // Lọc bớt result cũ nếu không phải ở chế độ xem lại (viewResultMode)
            if (!viewResultMode && (!activeDraft || !draftIds.includes(entry.partId))) continue;

            if (entry.status === 'graded') {
              restoredResults[entry.partId] = entry
              restoredIds.push(entry.partId)
              if (entry.transcript) {
                try {
                  restoredTranscripts[entry.partId] = JSON.parse(entry.transcript);
                } catch(e) {
                  restoredTranscripts[entry.partId] = entry.transcript;
                }
              }
            } else if (entry.status === 'failed') {
              restoredErrors[entry.partId] = { error: entry.error, answerId: entry.answerId }
              if (entry.transcript) {
                try {
                  restoredTranscripts[entry.partId] = JSON.parse(entry.transcript);
                } catch(e) {
                  restoredTranscripts[entry.partId] = entry.transcript;
                }
              }
            }
          }
        }
        if (restoredIds.length > 0) {
          // `...prev` sau cùng: nếu polling phiên này vừa set kết quả mới hơn thì giữ nguyên
          setResults(prev => ({ ...restoredResults, ...prev }))
          setSubmittedPartIds(prev => Array.from(new Set([...prev, ...restoredIds])))
        }
        if (Object.keys(restoredTranscripts).length > 0) {
          setTranscripts(prev => ({ ...restoredTranscripts, ...prev }))
        }
        if (Object.keys(restoredErrors).length > 0) {
          setGradingErrors(prev => ({ ...restoredErrors, ...prev }))
        }

        setPhase('exam')
      })
      .catch((err) => {
        setError(err?.response?.data?.message || err?.message || 'Không tìm thấy đề thi hoặc kết nối bị gián đoạn.')
      })
      .finally(() => setLoading(false))
  }, [id, resumeMode, userId, viewAttemptId, viewResultMode, previewMode])

  useEffect(() => {
    document.title = 'Bài thi Speaking | IELTS Pro'
    loadExam()
  }, [loadExam])



  useEffect(() => {
    if (!exam) return
    const allPartsDone = exam.speakingParts.every(p => results[p.id])
    if (allPartsDone && exam.speakingParts.length > 0) {
      const p = getFullTestStatus(id)
      if (p && typeof p.then === 'function') {
        p.then(data => { if (data?.isComplete) setFullTestStatus(data) }).catch(() => {})
      }
    }
  }, [results, exam, id])

  // Tải trọn gói (1 batch call duy nhất) toàn bộ gợi ý câu trả lời AI ngay khi có kết quả
  // từng Part (lúc đang thi) và trước khi hiển thị trang kết quả — đảm bảo 100% câu hỏi đã
  // có sẵn gợi ý ngay khi mở trang kết quả (0ms chờ khi bấm xem).
  useEffect(() => {
    if (!exam?.speakingParts || Object.keys(results || {}).length === 0) return

    const unloaded = collectUnloadedSampleItems(exam.speakingParts, results, transcripts, attemptedSampleKeysRef.current)
    if (unloaded.length === 0) return

    let cancelled = false
    prefetchSpeakingSampleAnswersBatch(unloaded)
      .finally(() => {
        for (const item of unloaded) {
          attemptedSampleKeysRef.current.add(item.cacheKey)
        }
        if (!cancelled) {
          setSamplesReadyTick(t => t + 1)
        }
      })

    return () => {
      cancelled = true
    }
  }, [exam, results, transcripts])

  // ── Stop recording + full cleanup when switching parts ───────────────────────
  useEffect(() => {
    forceCleanupAll()
  }, [activePart, forceCleanupAll])

  // ── Đồng bộ mobileView (chỉ ảnh hưởng layout mobile) ────────────────────────
  // Đổi part → về 'questions' (đọc câu hỏi trước). KHÔNG bao giờ tự ép ngược về
  // 'questions' ngoài lúc đổi part — user tự toggle. `mobileView` KHÔNG có ở đây
  // lẫn ở effect forceCleanupAll → toggle view không đụng phiên ghi âm.
  useEffect(() => { setMobileView('questions') }, [activePart])
  // Ép sang 'recording' khi panel phải có hoạt động cần thấy (đang ghi/nhận dạng/
  // chấm, part đã nộp) — chỉ đẩy một chiều.
  useEffect(() => {
    if (!exam) return
    const p = exam.speakingParts[activePart]
    if (!p) return
    const done = !!results[p.id]
    if (done || pendingSubmits[p.id] || submittingPartIds[p.id] || isRecording || isTranscribing || turnState === 'user_preparing' || turnState === 'ai_speaking' || turnState === 'user_speaking') setMobileView('recording')
  }, [exam, activePart, results, submittedPartIds, pendingSubmits, submittingPartIds, isRecording, isTranscribing, turnState])

  // Đếm ngược user_preparing (60s)
  useEffect(() => {
    if (turnState !== 'user_preparing') return
    let n = PART2_PREP_SECONDS
    setPrepSecondsLeft(n)
    const iv = setInterval(() => {
      n -= 1
      setPrepSecondsLeft(n)
      if (n <= 0) {
        clearInterval(iv)
        skipPrep()
      }
    }, 1000)
    return () => clearInterval(iv)
  }, [turnState, skipPrep])

  // Tự động dừng ghi âm/chuyển câu khi hết thời gian quy định (Part 2 tự động nộp luôn)
  useEffect(() => {
    if (turnState !== 'user_speaking') return
    const p = exam?.speakingParts?.[activePart]
    if (!p) return
    const limit = getSpeakSecondsLimit(p.number)
    if (recordingSeconds >= limit) {
      if (p.number === 2) {
        handlePart2Submit()
      } else {
        handleNextQuestion()
      }
    }
  }, [turnState, recordingSeconds, activePart, exam, handlePart2Submit, handleNextQuestion, getSpeakSecondsLimit])

  const handleBack = useCallback(() => {
    if (exam?.seriesId) {
      navigate(`/full-test/${exam.seriesId}?book=${exam.bookNumber}`)
    } else {
      navigate('/speaking')
    }
  }, [exam, navigate])

  const handleExitResult = useCallback(() => {
    if (window.history.length > 1 && window.history.state?.idx > 0) {
      navigate(-1)
    } else {
      handleBack()
    }
  }, [handleBack, navigate])

  const clearPartError = useCallback((partId) => setGradingErrors(prev => {
    if (!(partId in prev)) return prev
    const next = { ...prev }
    delete next[partId]
    return next
  }), [])

  const markPartSubmitting = useCallback((partId, isBusy) => {
    if (isBusy) {
      submittingPartIdsRef.current = { ...submittingPartIdsRef.current, [partId]: true }
      setSubmittingPartIds(prev => (prev[partId] ? prev : { ...prev, [partId]: true }))
    } else {
      if (submittingPartIdsRef.current[partId]) {
        const nextRef = { ...submittingPartIdsRef.current }
        delete nextRef[partId]
        submittingPartIdsRef.current = nextRef
      }
      setSubmittingPartIds(prev => {
        if (!prev[partId]) return prev
        const next = { ...prev }
        delete next[partId]
        return next
      })
    }
  }, [])

  const clearPollTimer = useCallback((partId) => {
    const existing = pollTimersRef.current.get(partId)
    if (existing) {
      clearTimeout(existing)
      pollTimersRef.current.delete(partId)
    }
  }, [])

  const pollStatus = useCallback(async (answerId, part, pollCount = 0) => {
    if (pollCount >= 60) {
      clearPollTimer(part.id)
      const timeoutMsg = 'Hết thời gian chờ nhận xét (90 giây). Vui lòng thử lại.'
      setGradingErrors(prev => ({ ...prev, [part.id]: { error: timeoutMsg, answerId } }))
      markPartSubmitting(part.id, false)
      setRetryingPart(prev => (prev === part.id ? null : prev))
      showToast(`Part ${part.number}: ${timeoutMsg}`, 'error')
      return
    }

    try {
      const res = await getSpeakingStatus(answerId)
      if (res.status === 'graded') {
        clearPollTimer(part.id)
        setResults(prev => ({ ...prev, [part.id]: res }))
        markPartSubmitting(part.id, false)
        setRetryingPart(prev => (prev === part.id ? null : prev))
        clearPartError(part.id)
        queryClient.invalidateQueries({ queryKey: ['userStats'] })
        queryClient.invalidateQueries({ queryKey: ['myHistory'] })
      } else if (res.status === 'failed') {
        clearPollTimer(part.id)
        const failMsg = res.error || 'Lỗi nhận xét AI'
        setGradingErrors(prev => ({ ...prev, [part.id]: { error: failMsg, answerId: res.answerId ?? answerId } }))
        markPartSubmitting(part.id, false)
        setRetryingPart(prev => (prev === part.id ? null : prev))
        showToast(`Part ${part.number}: ${failMsg}`, 'error')
      } else {
        // Pending or grading
        clearPollTimer(part.id)
        const timer = setTimeout(() => pollStatus(answerId, part, pollCount + 1), 1500)
        pollTimersRef.current.set(part.id, timer)
      }
    } catch (err) {
      clearPollTimer(part.id)
      const errMsg = err.response?.data?.message || 'Lỗi kiểm tra kết quả nhận xét'
      setGradingErrors(prev => ({ ...prev, [part.id]: { error: errMsg, answerId } }))
      markPartSubmitting(part.id, false)
      setRetryingPart(prev => (prev === part.id ? null : prev))
      showToast(`Part ${part.number}: ${errMsg}`, 'error')
    }
  }, [clearPartError, clearPollTimer, markPartSubmitting, showToast])

  // Chấm lại bài ĐÃ nộp (status='failed') từ transcript đã lưu — không cần ghi âm
  // lại. Khác handleResubmit (Task 3): dùng khi lỗi hạ tầng AI, không phải muốn
  // nói lại nội dung.
  const retryPart = useCallback(async (part) => {
    const entry = gradingErrors[part.id]
    if (!entry?.answerId || retryingPart) return
    setRetryingPart(part.id)
    markPartSubmitting(part.id, true)
    clearPartError(part.id)
    try {
      const r = await retrySpeakingGrading(entry.answerId)
      pollStatus(r.answerId, part)
    } catch (e) {
      setGradingErrors(prev => ({ ...prev, [part.id]: { error: e.response?.data?.message || 'Lỗi chấm lại, thử lại nhé!', answerId: entry.answerId } }))
      markPartSubmitting(part.id, false)
      setRetryingPart(null)
    }
  }, [gradingErrors, retryingPart, clearPartError, pollStatus, markPartSubmitting])

  // "Nộp lại" (Task 3) — cho part ĐÃ chấm xong nói lại từ đầu. Chỉ xoá state cục
  // bộ (results/submittedPartIds/gradingErrors); bản ghi SpeakingAnswer cũ trong
  // DB giữ nguyên — /submit luôn tạo bản ghi MỚI, my-results tự ưu tiên bản mới nhất.
  const handleResubmit = useCallback((part) => {
    setResults(prev => {
      if (!(part.id in prev)) return prev
      const next = { ...prev }
      delete next[part.id]
      return next
    })
    setSubmittedPartIds(ids => ids.filter(pid => pid !== part.id))
    setTranscripts(prev => {
      const next = { ...prev }
      delete next[part.id]
      return next
    })
    clearPartError(part.id)
    setConfirmResubmitId(null)
  }, [clearPartError])


  const submitPart = useCallback(async (part) => {
    if (!part || submittingPartIdsRef.current[part.id]) return
    const isCurrentActivePart = exam?.speakingParts?.[activePart]?.id === part.id
    const transcriptArray = transcriptsRef.current[part.id] || []
    const transcript = Array.isArray(transcriptArray) ? JSON.stringify(transcriptArray) : transcriptArray

    markPartSubmitting(part.id, true)
    clearPartError(part.id)
    try {
      const r = await submitSpeakingExam(id, part.id, transcript)
      setSubmittedPartIds(ids => ids.includes(part.id) ? ids : [...ids, part.id])

      if (r.answerId && r.status === 'pending') {
        pollStatus(r.answerId, part)
      } else {
        setResults(prev => ({ ...prev, [part.id]: r }))
        markPartSubmitting(part.id, false)
      }
    } catch (e) {
      if (e.response?.data?.code === 'DUPLICATE_ANSWER') {
        setTranscripts(prev => ({ ...prev, [part.id]: [] }))
        if (isCurrentActivePart) {
          setTurnState('idle')
          setActiveQuestionIndex(0)
        }
      }
      const errMsg = e.response?.data?.message || 'Lỗi nộp bài, thử lại nhé!'
      setGradingErrors(prev => ({ ...prev, [part.id]: { error: errMsg } }))
      markPartSubmitting(part.id, false)
      showToast(`Part ${part.number}: ${errMsg}`, 'error')
    }
  }, [id, exam, activePart, pollStatus, clearPartError, markPartSubmitting, showToast])

  // Nộp bài 1 lần duy nhất cho mọi Part (Part 1, Part 2, Part 3):
  // - Nếu audio của part đang dừng ghi âm hoặc Whisper đang nhận dạng -> tự xếp hàng
  //   gửi ngầm ngay khi hoàn tất (KHÔNG từ chối click hay bắt bấm lần 2).
  // - Nếu còn part kế tiếp -> chuyển ngay sang part kế tiếp chỉ với 1 lần bấm.
  // - Nếu là part cuối -> hiển thị ngay trạng thái đang xử lý/chấm điểm.
  const requestSubmitPart = useCallback((partToSubmit) => {
    const p = partToSubmit || exam?.speakingParts?.[activePart]
    if (!p) return
    if (pendingSubmitsRef.current[p.id] || submittingPartIdsRef.current[p.id]) return

    const isCurrentActivePart = exam?.speakingParts?.[activePart]?.id === p.id
    const wasRec = Boolean(isCurrentActivePart && isRecording)
    if (wasRec) {
      stopRecording()
    }

    const partPendingCount = pendingTranscribingParts?.[p.id] || 0
    const needsWaitForAudio = wasRec || partPendingCount > 0 || (isCurrentActivePart && isTranscribing)

    const currentIndex = exam?.speakingParts?.findIndex(sp => sp.id === p.id) ?? activePart
    const hasNextPart = currentIndex >= 0 && currentIndex < (exam?.speakingParts?.length ?? 0) - 1
    if (isCurrentActivePart && hasNextPart) {
      setActivePart(currentIndex + 1)
      setTurnState('idle')
      setActiveQuestionIndex(0)
    } else if (isCurrentActivePart && p.number === 2) {
      setTurnState('completed')
    }

    if (needsWaitForAudio) {
      const entry = { part: p, wasRecording: wasRec }
      pendingSubmitsRef.current = { ...pendingSubmitsRef.current, [p.id]: entry }
      setPendingSubmits(prev => ({ ...prev, [p.id]: entry }))
    } else {
      submitPart(p)
    }
  }, [exam, activePart, isRecording, isTranscribing, pendingTranscribingParts, stopRecording, submitPart])

  handlePart2SubmitRef.current = () => {
    const p = exam?.speakingParts?.[activePart] || exam?.speakingParts?.find(sp => sp.number === 2)
    requestSubmitPart(p)
  }

  // ── Tự động gửi bài cho các Part đã bấm nộp 1 lần sau khi ghi âm & Whisper xong ─
  useEffect(() => {
    const entries = Object.values(pendingSubmits)
    if (entries.length === 0) return

    const hasPerPartTracker = pendingTranscribingParts !== undefined
    const readyEntries = []

    for (const entry of entries) {
      const pid = entry.part.id
      const isCurrentActivePart = exam?.speakingParts?.[activePart]?.id === pid
      const partPendingCount = pendingTranscribingParts?.[pid] || 0
      const stillWaiting = hasPerPartTracker
        ? partPendingCount > 0 || (entry.wasRecording && isRecording && isCurrentActivePart)
        : (isTranscribing || (entry.wasRecording && isRecording))

      if (!stillWaiting) {
        readyEntries.push(entry)
      }
    }

    if (readyEntries.length === 0) return

    const readyIds = new Set(readyEntries.map(e => e.part.id))
    const nextPendingRef = { ...pendingSubmitsRef.current }
    for (const rid of readyIds) delete nextPendingRef[rid]
    pendingSubmitsRef.current = nextPendingRef

    setPendingSubmits(prev => {
      let changed = false
      const next = { ...prev }
      for (const rid of readyIds) {
        if (rid in next) {
          delete next[rid]
          changed = true
        }
      }
      return changed ? next : prev
    })

    for (const entry of readyEntries) {
      submitPart(entry.part)
    }
  }, [pendingSubmits, pendingTranscribingParts, isRecording, isTranscribing, exam, activePart, submitPart])

  if (loading) return <SkeletonExamPage variant="speaking" />
  if (error || !exam) {
    return (
      <ExamErrorState
        title="Không thể tải đề thi Speaking"
        message={error || 'Không tìm thấy đề thi hoặc đề thi đã bị gỡ bỏ.'}
        onRetry={loadExam}
        onBack={handleBack}
        backLabel="Quay lại danh sách"
      />
    )
  }

  const allDone = exam.speakingParts.every(p => results[p.id])


  // ── Result ────────────────────────────────────────────────────────────────
  if (allDone || (viewAttemptId && exam.speakingParts.some(p => results[p.id]))) {
    const pendingResultSamples = collectUnloadedSampleItems(
      exam.speakingParts,
      results,
      transcripts,
      attemptedSampleKeysRef.current
    )
    if (pendingResultSamples.length > 0) {
      return (
        <div className="min-h-screen bg-zinc-50/50 flex flex-col items-center justify-center gap-3 px-6">
          <div className="w-10 h-10 border-3 border-zinc-200 border-t-indigo-600 rounded-full animate-spin" />
          <p className="text-sm font-semibold text-zinc-800 m-0">Đang tổng hợp kết quả và câu trả lời gợi ý...</p>
          <p className="text-xs text-zinc-500 m-0">Toàn bộ gợi ý nâng band đang được tải sẵn để bạn xem tức thì.</p>
        </div>
      )
    }

    const partScores = exam.speakingParts.filter(p => results[p.id]).map(p => bandNum(results[p.id].overall))
    const avg = partScores.length ? partScores.reduce((a, b) => a + b, 0) / partScores.length : 0
    const overallBand = Math.round(Math.min(9, Math.max(0, avg)) * 2) / 2

    return (
      <div className="min-h-screen bg-zinc-50/50 text-zinc-600 font-sans">
        {/* Sticky Header */}
        <div className="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-zinc-200 px-6 py-3 flex items-center">
          <div style={{ flex: 1 }} />
          <div style={{ textAlign: 'center' }}>
            <p className="font-bold text-sm text-zinc-900 m-0">
              Kết quả Speaking — AI chấm bài
            </p>
            <p className="text-xs text-zinc-500 m-0">
              {formatExamDisplayTitle(exam, 'speaking')}
            </p>
          </div>
          <div style={{ flex: 1, display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={handleExitResult}
              aria-label="Đóng"
              className="w-8 h-8 rounded-full border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700 text-xs font-bold cursor-pointer flex items-center justify-center transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="w-full max-w-4xl mx-auto px-4 sm:px-6 py-6 pb-16">
          <div className="flex flex-col gap-8">
            
            
            
            {/* ── Score Card Hero Section ── */}
            <div className="w-full max-w-4xl mx-auto rounded-[26px] border border-[#BFDBFE] bg-[#E0EDFF] p-6 sm:p-7 shadow-xs mb-8">
              {/* Row 1: Header (FULL TEST + Date on left, Retake button on right) */}
              <div className="flex items-center justify-between gap-4 mb-6">
                <div className="flex items-center gap-3.5">
                  <span className="text-[#1D4ED8] font-bold text-sm tracking-wider uppercase">
                    FULL TEST
                  </span>
                  <span className="text-zinc-600 text-xs font-medium">
                    {(() => {
                      const firstResult = Object.values(results)[0];
                      const testDate = firstResult?.createdAt ? new Date(firstResult.createdAt) : new Date();
                      return testDate.toISOString().slice(0, 10) + ' | ' + testDate.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
                    })()}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (user) {
                      clearDraft(user.id || user._id, id, 'speaking')
                      const examTitle = formatExamDisplayTitle(exam, 'speaking') || 'IELTS Speaking'
                      saveDraft({
                        userId: user.id || user._id,
                        examId: id,
                        skillType: 'speaking',
                        data: { transcripts: {}, submittedPartIds: [], isRetake: true },
                        timeRemaining: null,
                        examTitle,
                        totalQuestions: 3,
                      })
                    }
                    window.location.href = window.location.pathname
                  }}
                  className="h-9 px-5 rounded-full bg-white hover:bg-zinc-50 border border-zinc-200/90 text-zinc-700 text-[13px] font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-2xs"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-zinc-600" />
                  <span>Thi lại</span>
                </button>
              </div>

              {/* Row 2: Overall Score (vòng tròn riêng + ±0.5 bên cạnh) + Per-Part Scores */}
              <div className="flex items-center gap-5 sm:gap-7 mb-6">
                <div className="flex items-center gap-2 shrink-0">
                  <div className={"w-16 h-16 rounded-full flex items-center justify-center font-extrabold text-[26px] shadow-xs shrink-0 " + getHeroCircleClass(overallBand)}>
                    {overallBand}
                  </div>
                  {overallBand !== '–' && overallBand != null && (
                    <span
                      className="text-xs sm:text-[13px] font-bold text-zinc-600 select-none cursor-help tracking-tight"
                      title="Điểm do AI ước lượng, có thể chênh khoảng ±0.5 so với giám khảo thật."
                    >
                      ±0.5
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-5 sm:gap-7">
                  {exam.speakingParts.map(p => {
                    const partScore = results[p.id]?.overall != null ? bandNum(results[p.id].overall) : '–'
                    return (
                      <div key={p.id} className="flex items-center gap-2">
                        <span className="text-xs sm:text-[13px] font-bold text-[#1D4ED8] tracking-wider uppercase">
                          PART {p.number}
                        </span>
                        <span className={"w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-xs sm:text-[13px] font-extrabold leading-none shadow-2xs shrink-0 " + getHeroBadgeClass(results[p.id]?.overall)}>
                          {partScore}
                        </span>
                        {partScore !== '–' && partScore != null && (
                          <span
                            className="text-xs sm:text-[13px] font-bold text-zinc-600 select-none cursor-help tracking-tight"
                            title="Điểm do AI ước lượng, có thể chênh khoảng ±0.5 so với giám khảo thật."
                          >
                            ±0.5
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Row 3: 4 Criteria White Pill Badges */}
              <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                {(() => {
                  let totalF = 0, totalV = 0, totalG = 0, totalP = 0;
                  let validParts = 0;
                  exam.speakingParts.forEach(p => {
                     const r = results[p.id];
                     if (r) {
                        totalF += bandNum(r.criteria?.fluency?.score);
                        totalV += bandNum(r.criteria?.vocabulary?.score);
                        totalG += bandNum(r.criteria?.grammar?.score);
                        totalP += bandNum(r.criteria?.pronunciation?.score);
                        validParts++;
                     }
                  });
                  const avgF = validParts > 0 ? roundIeltsScore(totalF / validParts) : '–';
                  const avgV = validParts > 0 ? roundIeltsScore(totalV / validParts) : '–';
                  const avgG = validParts > 0 ? roundIeltsScore(totalG / validParts) : '–';
                  const avgP = validParts > 0 ? roundIeltsScore(totalP / validParts) : '–';
                  return (
                    <>
                      <span className="bg-white text-zinc-800 border border-zinc-200/80 px-4 py-1.5 rounded-full text-[13px] font-semibold shadow-2xs">
                        Fluency & Coherence: {avgF}
                      </span>
                      <span className="bg-white text-zinc-800 border border-zinc-200/80 px-4 py-1.5 rounded-full text-[13px] font-semibold shadow-2xs">
                        Lexical Resource: {avgV}
                      </span>
                      <span className="bg-white text-zinc-800 border border-zinc-200/80 px-4 py-1.5 rounded-full text-[13px] font-semibold shadow-2xs">
                        Grammatical Range: {avgG}
                      </span>
                      <span className="bg-white text-zinc-800 border border-zinc-200/80 px-4 py-1.5 rounded-full text-[13px] font-semibold shadow-2xs">
                        Pronunciation: {avgP}
                      </span>
                    </>
                  )
                })()}
              </div>
            </div>

            {/* Per-part results: Luyện Nói card format */}
            <div className="flex flex-col gap-4">
              {exam.speakingParts.map(part => {
                const r = results[part.id]
                if (!r) return null
                let partTitle = `Speaking Part ${part.number}`
                if (part.number === 2) {
                  // Part 2: Mô tả / Hướng dẫn cho thí sinh là phần trước '\n===\n' trong part.cueCard
                  if (part.cueCard && part.cueCard.includes('\n===\n')) {
                    const instructions = part.cueCard.split('\n===\n')[0].trim()
                    if (instructions) {
                      partTitle = instructions
                    } else if (part.topic && part.topic.trim()) {
                      partTitle = part.topic.trim()
                    }
                  } else if (part.topic && part.topic.trim()) {
                    partTitle = part.topic.trim()
                  }
                } else {
                  // Part 1 & 3: Mô tả / Hướng dẫn cho thí sinh được lưu trực tiếp trong part.cueCard
                  if (part.cueCard && part.cueCard.trim()) {
                    const desc = part.cueCard.includes('\n===\n')
                      ? part.cueCard.split('\n===\n')[0].trim()
                      : part.cueCard.trim()
                    if (desc) {
                      partTitle = desc
                    } else if (part.topic && part.topic.trim()) {
                      partTitle = part.topic.trim()
                    }
                  } else if (part.topic && part.topic.trim()) {
                    partTitle = part.topic.trim()
                  }
                }

                const fluencyScore = r.criteria?.fluency?.score ?? '–'
                const vocabScore = r.criteria?.vocabulary?.score ?? '–'
                const grammarScore = r.criteria?.grammar?.score ?? '–'
                const pronScore = r.criteria?.pronunciation?.score ?? '–'

                return (
                  <div key={part.id} className="bg-white border border-zinc-200 rounded-2xl p-5 mb-4 shadow-xs">
                    {/* Header Part Card */}
                    <div className="flex items-start justify-between gap-4 mb-3">
                      <div>
                        <span className="text-xs font-semibold text-zinc-500 uppercase tracking-wider line-clamp-1" title={partTitle}>
                          {partTitle}
                        </span>
                      </div>
                      
                    </div>

                    {/* Transcript block */}
                    <div className="flex flex-col gap-4 mb-4">
                      {buildSpeakingResultQuestionItems(part, transcripts[part.id], r).map(({ q, idx, ans, ansIdx, questionTitle, hasAnswer }) => {
                        const isGraded = hasAnswer && !r.insufficient;

                        const partAvgScore = r.score
                          ? roundIeltsScore(r.score)
                          : roundIeltsScore((parseFloat(fluencyScore) + parseFloat(vocabScore) + parseFloat(grammarScore) + parseFloat(pronScore)) / 4);

                        const questionScore = isGraded ? (partAvgScore === 'NaN' ? '–' : partAvgScore) : '0';
                        const qFluency = isGraded ? fluencyScore : '0';
                        const qVocab = isGraded ? vocabScore : '0';
                        const qGrammar = isGraded ? grammarScore : '0';
                        const qPron = isGraded ? pronScore : '0';

                        return (
                          <SpeakingResultQuestionCard
                            key={q?.id ?? idx}
                            q={q}
                            idx={idx}
                            ans={ans}
                            ansIdx={ansIdx}
                            r={r}
                            part={part}
                            questionTitle={questionTitle}
                            hasAnswer={hasAnswer}
                            isGraded={isGraded}
                            questionScore={questionScore}
                            qFluency={qFluency}
                            qVocab={qVocab}
                            qGrammar={qGrammar}
                            qPron={qPron}
                          />
                        );
                      })}
                    </div>

                  </div>
                )
              })}
            </div>

          </div>
        </div>
      </div>
    )
  }

  // ── Exam ──────────────────────────────────────────────────────────────────
  const part = exam.speakingParts[activePart]
  const partTranscript = transcripts[part.id] || ''
  const partTranscripts = transcripts[part.id] || [];
  const wordCount = Array.isArray(partTranscripts)
    ? partTranscripts.reduce((acc, curr) => acc + (curr.text || '').split(/\s+/).filter(Boolean).length, 0)
    : partTranscripts.trim().split(/\s+/).filter(Boolean).length;
  const partDone = isPartDone(part.id)
  const partBusy = isPartBusy(part.id)
  const partGradingError = gradingErrors[part.id] || null
  const allPartsAccountedFor =
    exam.speakingParts.length > 0 &&
    exam.speakingParts.every(p => isPartDone(p.id) || pendingSubmits[p.id] || submittingPartIds[p.id])
  const hasInFlightSubmitOrGrade =
    Object.keys(pendingSubmits).length > 0 || Object.keys(submittingPartIds).length > 0
  const showFinalGradingOverlay = allPartsAccountedFor && hasInFlightSubmitOrGrade

  return (
    <>
    <div className="h-dvh flex flex-col overflow-hidden bg-zinc-50/50">
      {/* Header */}
      <header className="h-14 bg-white/95 backdrop-blur-md border-b border-zinc-200 px-6 flex items-center justify-between shrink-0 z-30">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-xs sm:text-sm font-semibold text-zinc-900 truncate">
            {formatExamDisplayTitle(exam, 'speaking')}
          </span>
          {previewMode && (
            <span className="text-[11px] bg-zinc-100 text-zinc-800 border border-zinc-200 px-2.5 py-0.5 rounded-full font-medium shrink-0">
              Chế độ Preview
            </span>
          )}
        </div>
        {!previewMode && (
          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs text-zinc-500 font-mono tabular-nums">
              {exam.speakingParts.filter(p => isPartDone(p.id)).length}/{exam.speakingParts.length} parts
            </span>
            <ReportIssueButton
              examId={exam?.id}
              skill="speaking"
              sourceType="exam"
              location={`${formatExamDisplayTitle(exam, 'speaking') || 'Speaking Exam'} · Part ${part?.number || 1}`}
            />
          </div>
        )}
      </header>

      {/* Mobile view toggle — chỉ render trên mobile; state riêng, không đụng activePart */}
      {isMobile && (
        <div className="flex flex-shrink-0 border-b border-zinc-200 bg-white">
          <button
            onClick={() => setMobileView('questions')}
            className={`flex-1 py-2.5 text-sm font-semibold border-b-2 transition-colors ${mobileView === 'questions' ? 'border-zinc-900 text-zinc-900 bg-zinc-100' : 'border-transparent text-zinc-500'}`}
          >
            Câu hỏi
          </button>
          <button
            onClick={() => setMobileView('recording')}
            className={`flex-1 py-2.5 text-sm font-semibold border-b-2 transition-colors ${mobileView === 'recording' ? 'border-zinc-900 text-zinc-900 bg-zinc-100' : 'border-transparent text-zinc-500'}`}
          >
            Ghi âm{wordCount > 0 ? ` · ${wordCount} từ` : ''}
          </button>
        </div>
      )}

      {/* Body */}
      {part.number === 2 ? (
        turnState === 'idle' ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 bg-white overflow-hidden relative">
            <div className="flex justify-between items-center w-full max-w-5xl absolute top-6 px-4 z-20">
              <div className="w-32"></div>
              <h2 className="text-xl font-black uppercase tracking-widest text-zinc-900">Part {part.number}</h2>
              <div className="w-32 text-right">
                <button onClick={handleBack} className="px-4 py-2 rounded-full border border-zinc-200 text-sm font-semibold text-zinc-600 hover:bg-zinc-100 bg-white cursor-pointer">Thoát</button>
              </div>
            </div>

            {/* Center content */}
            <div className="flex flex-col items-center justify-center flex-1 w-full max-w-3xl pb-24">
              <p className="text-sm text-zinc-500 italic mb-12 text-center">
                *Bạn có 1 phút để chuẩn bị và ghi chú cho chủ đề, sau đó có 2 phút để nói.
              </p>

              <button
                onClick={startInterview}
                disabled={partDone || partBusy}
                className="px-8 py-3 rounded-full font-bold text-base bg-indigo-600 text-white hover:bg-indigo-700 shadow-lg cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {(partDone || partBusy) ? 'Đã hoàn thành' : `Bắt đầu Part ${part.number}`}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-6 bg-zinc-50 overflow-hidden relative">
            {(() => {
              const cueText = part.cueCard ? (part.cueCard.indexOf('\n===\n') !== -1 ? part.cueCard.slice(part.cueCard.indexOf('\n===\n') + 5) : part.cueCard) : ''
              const topic = part.topic || ''
              return (
                <div className="flex flex-col w-full max-w-5xl z-10 px-4 h-full py-4">
                  <div className="flex justify-between items-center mb-8 shrink-0">
                    <div className="w-40 flex justify-start">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border-2 border-indigo-500 text-indigo-600 font-bold text-sm bg-indigo-50/50">
                        <History className="w-4 h-4" />
                        {turnState === 'user_preparing'
                          ? formatTime(prepSecondsLeft)
                          : (turnState === 'completed'
                            ? '00:00'
                            : formatTime(Math.max(0, getSpeakSecondsLimit(part.number) - recordingSeconds)))}
                      </span>
                    </div>
                    <h2 className="text-2xl font-black uppercase tracking-widest text-zinc-900">Part {part.number}</h2>
                    <div className="w-40 text-right">
                      {turnState === 'user_preparing' && (
                        <button onClick={handleBack} className="px-5 py-2 rounded-full border border-zinc-200 text-sm font-semibold text-zinc-600 hover:bg-zinc-100 cursor-pointer transition-colors bg-white">
                          Thoát
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col md:flex-row gap-6 mb-8 min-h-[300px] flex-1">
                    {/* Left: Cue Card */}
                    <div className="flex-1 bg-white border border-zinc-200 rounded-2xl p-8 shadow-sm text-left overflow-y-auto">
                      {topic && <h3 className="text-zinc-900 font-bold text-[17px] mb-4 leading-relaxed">{topic}</h3>}
                      <div className="text-zinc-700 whitespace-pre-wrap leading-relaxed text-base">
                        {cueText}
                      </div>
                    </div>
                    
                    {/* Right: Notes */}
                    <div className="flex-1">
                      <textarea 
                        className="w-full h-full bg-white border border-zinc-200 rounded-2xl p-8 shadow-sm resize-none focus:outline-none focus:border-indigo-400 focus:ring-1 focus:ring-indigo-400 text-zinc-700 transition-all placeholder:text-zinc-400 text-base"
                        placeholder="Ghi chú ở đây..."
                      ></textarea>
                    </div>
                  </div>

                  <div className="flex justify-between items-center px-4 pt-6 border-t border-zinc-200 shrink-0 h-16">
                    <div className="flex items-center min-w-[200px]">
                      {turnState === 'ai_speaking' && <p className="text-indigo-500 font-medium text-sm animate-pulse">Giám khảo đang đọc hướng dẫn...</p>}
                      {turnState === 'user_preparing' && <p className="text-indigo-500 font-medium text-sm">Đang có một phút để ghi chú...</p>}
                      {turnState === 'user_speaking' && <p className="text-red-500 font-medium text-sm animate-pulse">Đang thu âm câu trả lời...</p>}
                      {turnState === 'completed' && (
                        partBusy ? (
                          <p className="text-indigo-600 font-medium text-sm animate-pulse flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-indigo-600 animate-ping" />
                            {pendingSubmits[part.id] ? 'Đang xử lý giọng nói...' : 'Đang nộp Part 2...'}
                          </p>
                        ) : (
                          <p className="text-emerald-600 font-medium text-sm">Đã hoàn thành Part 2!</p>
                        )
                      )}
                    </div>
                    
                    <div className="flex flex-1 items-center justify-center">
                      {turnState === 'ai_speaking' && (
                        <div className="flex items-center gap-1.5 h-6">
                          {[1,2,3].map(n => <span key={n} className="w-1.5 bg-indigo-500 animate-pulse rounded-full h-full" style={{animationDelay: `${n*100}ms`}}/>)}
                        </div>
                      )}
                      {turnState === 'user_preparing' && <span className="w-2.5 h-2.5 rounded-full bg-indigo-500 animate-ping"></span>}
                      {turnState === 'user_speaking' && (
                        <div className="flex items-end gap-1.5 h-6 justify-center w-32">
                          {audioLevels.slice(0, 10).map((level, i) => (
                            <div
                              key={i}
                              className="w-1.5 rounded-full bg-red-500 transition-all duration-75"
                              style={{ height: `${Math.max(4, Math.round(level * 24))}px` }}
                            />
                          ))}
                        </div>
                      )}
                      {turnState === 'completed' && partBusy && (
                        <div className="flex items-center gap-1.5 h-6">
                          {[1,2,3].map(n => <span key={n} className="w-1.5 bg-indigo-500 animate-pulse rounded-full h-full" style={{animationDelay: `${n*100}ms`}}/>)}
                        </div>
                      )}
                    </div>

                    <div className="min-w-[200px] text-right">
                      {turnState === 'ai_speaking' && (
                        <button disabled className="px-6 py-2.5 rounded-full font-bold text-sm border-2 border-zinc-200 text-zinc-400 bg-zinc-50 cursor-not-allowed">
                          Đang nghe...
                        </button>
                      )}
                      {turnState === 'user_preparing' && (
                        <button onClick={skipPrep} className="px-6 py-2.5 rounded-full font-bold text-sm border-2 border-indigo-500 text-indigo-600 hover:bg-indigo-50 transition-all cursor-pointer bg-white">
                          Đã chuẩn bị xong
                        </button>
                      )}
                      {turnState === 'user_speaking' && (
                        <button 
                          onClick={handlePart2Submit} 
                          disabled={partBusy}
                          className="px-6 py-2.5 rounded-full font-bold text-sm border-2 border-red-500 text-red-600 hover:bg-red-50 transition-all cursor-pointer bg-white inline-flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                          <Square className="w-4 h-4" /> Nộp Part 2
                        </button>
                      )}
                      {turnState === 'completed' && (
                        <div className="flex items-center justify-end">
                          <button 
                            onClick={() => requestSubmitPart(part)} 
                            disabled={partBusy} 
                            className="px-6 py-2.5 rounded-full font-bold text-sm border-2 border-red-500 text-white bg-red-500 hover:bg-red-600 transition-all cursor-pointer inline-flex items-center gap-2 disabled:opacity-75 disabled:cursor-not-allowed shadow-md"
                          >
                            {partBusy ? (
                              <>
                                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                {pendingSubmits[part.id] ? 'Đang xử lý...' : 'Đang nộp...'}
                              </>
                            ) : (
                              'Nộp Part 2'
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )
            })()}
          </div>
        )
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center p-6 bg-white overflow-hidden relative">
           <div className="flex justify-between items-center w-full max-w-5xl absolute top-6 px-4 z-20">
              <div className="w-32"></div>
              <h2 className="text-xl font-black uppercase tracking-widest text-zinc-900">Part {part.number}</h2>
              <div className="w-32 text-right">
                <button onClick={handleBack} className="px-4 py-2 rounded-full border border-zinc-200 text-sm font-semibold text-zinc-600 hover:bg-zinc-100 bg-white cursor-pointer">Thoát</button>
              </div>
           </div>

           {/* Center content */}
           <div className="flex flex-col items-center justify-center flex-1 w-full max-w-3xl pb-24">
              <p className="text-sm text-zinc-500 italic mb-12">
                *Trả lời câu hỏi, sau đó nhấn Ghi nhận câu trả lời để sang câu tiếp theo.
              </p>

              {turnState === 'idle' && (
                 <button onClick={startInterview} disabled={partDone || partBusy} className="px-8 py-3 rounded-full font-bold text-base bg-indigo-600 text-white hover:bg-indigo-700 shadow-lg cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                   {(partDone || partBusy) ? 'Đã hoàn thành' : `Bắt đầu Part ${part.number}`}
                 </button>
              )}

              {turnState === 'ai_speaking' && (
                 <div className="flex flex-col items-center gap-12 w-full">
                    <h3 className="text-2xl font-bold text-[#c026d3] flex items-center justify-center gap-4 text-center leading-relaxed max-w-4xl px-8">
                      <span className="w-8 h-8 flex items-center justify-center rounded-full border-[2.5px] border-[#c026d3] text-[#c026d3] shrink-0 font-bold bg-white text-sm">?</span>
                      <span className="max-w-2xl">{part.questions[activeQuestionIndex]?.questionText}</span>
                    </h3>
                    <div className="w-16 h-16 flex items-center justify-center rounded-full bg-blue-50 text-blue-500 animate-pulse shadow-inner border border-blue-100">
                       <Volume2 className="w-8 h-8" />
                    </div>
                 </div>
              )}

              {turnState === 'user_speaking' && (
                 <div className="flex flex-col items-center gap-8 w-full">
                    {showQuestion && (
                      <h3 className="text-2xl font-bold text-[#c026d3] flex items-center justify-center gap-4 text-center leading-relaxed max-w-4xl px-8 mb-2">
                        <span className="w-8 h-8 flex items-center justify-center rounded-full border-[2.5px] border-[#c026d3] text-[#c026d3] shrink-0 font-bold bg-white text-sm">?</span>
                        <span className="max-w-2xl">{part.questions[activeQuestionIndex]?.questionText}</span>
                      </h3>
                    )}
                    <button onClick={() => setShowQuestion(!showQuestion)} className="px-5 py-2 rounded-full bg-zinc-50 text-zinc-500 font-medium text-sm hover:bg-zinc-100 transition-colors cursor-pointer border border-zinc-200">
                      {showQuestion ? 'Ẩn câu hỏi' : 'Hiện câu hỏi'}
                    </button>
                 </div>
              )}

              {turnState === 'completed' && (
                 <div className="flex flex-col items-center justify-center gap-6 w-full">
                    <p className="text-sm font-medium text-zinc-500 text-center max-w-sm leading-relaxed">Bạn đã trả lời xong tất cả câu hỏi. Hãy ấn nút <strong className="text-zinc-700 font-bold">Nộp Part {part.number}</strong> bên dưới để hệ thống chấm điểm nhé!</p>
                    <div className="flex items-center justify-center">
                      <button
                        onClick={() => requestSubmitPart(part)}
                        disabled={partBusy}
                        className="px-8 py-3 rounded-full font-bold text-sm bg-red-500 text-white hover:bg-red-600 transition-colors shadow-lg cursor-pointer flex items-center gap-2 disabled:opacity-75 disabled:cursor-not-allowed"
                      >
                        {partBusy ? (
                          <>
                            <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                            {pendingSubmits[part.id] ? 'Đang xử lý...' : 'Đang nộp...'}
                          </>
                        ) : (
                          `Nộp Part ${part.number}`
                        )}
                      </button>
                    </div>
                 </div>
              )}
           </div>

           {/* Bottom bar for user_speaking */}
           {turnState === 'user_speaking' && (
              <div className="w-full absolute bottom-0 left-0 h-24 border-t border-zinc-100 bg-white px-8 flex items-center justify-between shadow-[0_-4px_20px_rgba(0,0,0,0.03)] z-30">
                 <div className="flex items-center gap-3 w-40">
                    <span className="w-3 h-3 rounded-full bg-cyan-400 animate-pulse"></span>
                    <span className="text-cyan-500 font-bold text-sm">Đang ghi âm...</span>
                 </div>
                 
                 <div className="flex items-center gap-8 flex-1 justify-center">
                    <div className="flex items-end gap-1.5 h-10 w-24 justify-center">
                       {audioLevels.slice(0, 7).map((l, i) => <div key={i} className="w-2 bg-cyan-400 rounded-full transition-all" style={{height: `${Math.max(6, l*40)}px`}}/>)}
                    </div>
                    <div className="w-14 h-14 rounded-full flex items-center justify-center shadow-sm relative bg-white">
                       <svg className="absolute inset-0 w-full h-full -rotate-90 z-0" viewBox="0 0 100 100">
                         
                         <circle cx="50" cy="50" r="48" fill="none" stroke="#4f46e5" strokeWidth="4" strokeDasharray="301.59" strokeDashoffset={`${301.59 * (1 - (recordingSeconds / getSpeakSecondsLimit(part.number)))}`} strokeLinecap="round" className="transition-all duration-1000 ease-linear" />
                       </svg>
                       <span className="text-xs font-bold text-indigo-900 tabular-nums z-10">{formatTime(recordingSeconds)}</span>
                    </div>
                 </div>
                 
                 <div className="w-60 text-right">
                   <button onClick={handleNextQuestion} className="px-8 py-3.5 rounded-full font-bold text-sm bg-indigo-700 text-white hover:bg-indigo-800 transition-colors shadow-lg cursor-pointer active:scale-95 whitespace-nowrap">
                      Ghi nhận câu trả lời
                   </button>
                 </div>
              </div>
           )}
        </div>
      )}

    </div>

    {/* Exit confirmation modal — Back nút trình duyệt hoặc nút Header */}
    <ExitConfirmModal open={showExitModal} onStay={stayInExam} onLeave={() => leaveExam(exitPath)} />

    {/* Loading overlay khi nộp bài */}
    {showFinalGradingOverlay && (
      <div className="fixed inset-0 z-50 bg-white/80 backdrop-blur-xs flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 border-3 border-zinc-200 border-t-zinc-900 rounded-full animate-spin" />
        <p className="text-sm font-medium text-zinc-700">Đang chấm điểm và tổng hợp kết quả...</p>
      </div>
    )}
    </>
  )
}
