import { useState, useRef, useEffect, useCallback } from 'react';
import api from '../utils/axios';
import { useToast } from '../context/ToastContext';

/**
 * useSpeechRecording — Whisper-only speech recording hook.
 *
 * Tất cả trình duyệt (Chrome, Edge, Brave, Firefox, Safari) đều dùng
 * MediaRecorder + Groq Whisper. Web Speech API đã bị loại bỏ hoàn toàn
 * để đảm bảo hành vi đồng nhất 100%: waveform động, timer, audio blob
 * cho nút Play, và không nối chồng transcript khi ghi âm lại.
 */
export function useSpeechRecording(transcripts, setTranscripts) {
  const { showToast } = useToast();
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [pendingTranscribingParts, setPendingTranscribingParts] = useState({});
  const [interimText, setInterimText] = useState(''); // kept for API compat, always ''
  const [transcribeError, setTranscribeError] = useState(null);
  const [audioLevels, setAudioLevels] = useState([0.2, 0.4, 0.3, 0.2]);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordingAudioUrl, setRecordingAudioUrl] = useState(null);

  // Native resource refs
  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const audioChunksRef = useRef([]);
  const pendingByPartRef = useRef(new Map());
  const isMountedRef = useRef(true);

  // Control refs
  const isRecordingRef = useRef(false);
  const userStoppedRef = useRef(false);

  // Web Audio API refs
  const audioContextRef = useRef(null);
  const animFrameRef = useRef(null);
  const timerIntervalRef = useRef(null);

  // Stale-closure guard for transcripts
  const transcriptsRef = useRef(transcripts);
  useEffect(() => {
    transcriptsRef.current = transcripts;
  }, [transcripts]);

  const adjustPendingCount = useCallback((pId, delta) => {
    if (pId == null) return;
    const current = pendingByPartRef.current.get(pId) || 0;
    const next = Math.max(0, current + delta);
    if (next === 0) {
      pendingByPartRef.current.delete(pId);
    } else {
      pendingByPartRef.current.set(pId, next);
    }
    if (!isMountedRef.current) return;
    setPendingTranscribingParts(Object.fromEntries(pendingByPartRef.current.entries()));
    setIsTranscribing(pendingByPartRef.current.size > 0);
  }, []);

  // ── Waveform Analysis ────────────────────────────────────────────────────────

  const stopWaveformAnalysis = useCallback(() => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      audioContextRef.current.close();
      audioContextRef.current = null;
    }
    setAudioLevels([0.2, 0.4, 0.3, 0.2]);
    setRecordingSeconds(0);
  }, []);

  const startWaveformAnalysis = useCallback((stream) => {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.6;
      ctx.createMediaStreamSource(stream).connect(analyser);
      audioContextRef.current = ctx;

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      // Các dải tần tập trung vào vùng giọng nói (80–5000Hz) với overlap
      const BAR_RANGES = [
        { start: 1,  end: 6  },
        { start: 3,  end: 12 },
        { start: 6,  end: 20 },
        { start: 10, end: 30 },
      ];
      const PHASE_OFFSETS = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5];
      let frameCount = 0;

      const tick = () => {
        analyser.getByteFrequencyData(dataArray);
        frameCount++;
        const levels = BAR_RANGES.map(({ start, end }, i) => {
          let sum = 0;
          for (let j = start; j <= end; j++) sum += dataArray[j];
          const raw = Math.min(1, (sum / (end - start + 1)) / 120);
          const idle = 0.12 + 0.08 * Math.sin(frameCount * 0.08 + PHASE_OFFSETS[i]);
          return Math.max(idle, raw);
        });
        setAudioLevels(levels);
        animFrameRef.current = requestAnimationFrame(tick);
      };
      animFrameRef.current = requestAnimationFrame(tick);

      // Timer
      setRecordingSeconds(0);
      let secs = 0;
      timerIntervalRef.current = setInterval(() => {
        secs += 1;
        setRecordingSeconds(secs);
      }, 1000);
    } catch (e) {
      console.warn('Web Audio API unavailable, waveform disabled:', e.message);
    }
  }, []);

  // ── Object URL management ────────────────────────────────────────────────────

  const revokeAudioUrl = useCallback(() => {
    setRecordingAudioUrl(prev => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, []);

  // ── Cleanup ──────────────────────────────────────────────────────────────────

  const stopActiveRecorderForTranscription = useCallback(() => {
    const mr = mediaRecorderRef.current;
    if (mr?.state === 'recording') {
      if (!mr._cancelled && !mr._stopCounted) {
        mr._stopCounted = true;
        adjustPendingCount(mr._partId, 1);
      }
      mr.stop();
    }
  }, [adjustPendingCount]);

  const cleanupRecording = useCallback(() => {
    stopActiveRecorderForTranscription();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
  }, [stopActiveRecorderForTranscription]);

  const forceCleanupAll = useCallback(() => {
    userStoppedRef.current = true;
    isRecordingRef.current = false;
    cleanupRecording();
    stopWaveformAnalysis();
    setIsRecording(false);
    setInterimText('');
  }, [cleanupRecording, stopWaveformAnalysis]);

  // ── Stop / Cancel ────────────────────────────────────────────────────────────

  const stopRecording = useCallback(() => {
    userStoppedRef.current = true;
    isRecordingRef.current = false;
    stopWaveformAnalysis();
    stopActiveRecorderForTranscription();
    setIsRecording(false);
  }, [stopWaveformAnalysis, stopActiveRecorderForTranscription]);

  const cancelRecording = useCallback(() => {
    userStoppedRef.current = true;
    isRecordingRef.current = false;
    stopWaveformAnalysis();
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current._cancelled = true;
      mediaRecorderRef.current.stop();
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    setIsRecording(false);
  }, [stopWaveformAnalysis]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      cancelRecording();
      revokeAudioUrl();
    };
  }, [cancelRecording, revokeAudioUrl]);

  // ── Core recording function (Whisper-only, tất cả trình duyệt) ──────────────

  const startRecording = useCallback(async (partId, questionId) => {
    // Reset state trước khi bắt đầu ghi âm mới
    forceCleanupAll();
    const capturedPartId = partId;
    const capturedQuestionId = questionId;
    revokeAudioUrl();
    userStoppedRef.current = false;
    setTranscribeError(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      // Khởi động waveform animation ngay khi có stream
      startWaveformAnalysis(stream);

      const mimeType = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/ogg',
        'audio/mp4',
      ].find(t => MediaRecorder.isTypeSupported(t)) || '';

      const mr = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      mr._cancelled = false;
      mr._partId = capturedPartId;
      mr._stopCounted = false;
      const chunks = [];
      audioChunksRef.current = chunks;
      isRecordingRef.current = true;

      mr.ondataavailable = e => {
        if (e.data && e.data.size > 0) {
          chunks.push(e.data);
        }
      };

      mr.onstop = async () => {
        const isCurrentRecorder = mediaRecorderRef.current === mr;
        if (isCurrentRecorder) {
          stopWaveformAnalysis();
          if (streamRef.current) {
            streamRef.current.getTracks().forEach(t => t.stop());
            streamRef.current = null;
          }
          isRecordingRef.current = false;
          setIsRecording(false);
        } else {
          // Luôn đóng tracks của stream cũ nếu recorder mới đã thay thế
          stream.getTracks().forEach(t => t.stop());
        }

        if (mr._cancelled) {
          if (mr._stopCounted) {
            mr._stopCounted = false;
            adjustPendingCount(capturedPartId, -1);
          }
          return;
        }

        if (!mr._stopCounted) {
          mr._stopCounted = true;
          adjustPendingCount(capturedPartId, 1);
        }

        try {
          if (!chunks || chunks.length === 0) {
            if (isMountedRef.current) {
              setTranscribeError('Chưa ghi nhận được giọng nói, vui lòng thử lại.');
            }
            return;
          }

          const finalMime = mr.mimeType || 'audio/webm';
          const fullAudioBlob = new Blob(chunks, { type: finalMime });

          if (fullAudioBlob.size < 1000) {
            if (isMountedRef.current) {
              setTranscribeError('Đoạn ghi âm quá ngắn, vui lòng thử lại.');
            }
            return;
          }

          // Tạo Object URL cho nút Play trước khi upload
          if (isMountedRef.current) {
            const objectUrl = URL.createObjectURL(fullAudioBlob);
            setRecordingAudioUrl(objectUrl);
            setTranscribeError(null);
          }

          const formData = new FormData();
          const ext = finalMime.includes('mp4') ? 'mp4' : 'webm';
          formData.append('audio', fullAudioBlob, `speech_recording.${ext}`);
          let promptStr = '';
          const existing = transcriptsRef.current[capturedPartId];
          if (Array.isArray(existing)) {
            promptStr = existing.map(a => a.text).join(' ');
          } else if (typeof existing === 'string') {
            promptStr = existing;
          }
          formData.append('prompt', promptStr);

          const res = await api.post('/speaking/transcribe', formData, {
            headers: { 'Content-Type': 'multipart/form-data' },
          });

          if (!isMountedRef.current) return;

          const text = (res.data.transcript || '').trim();
          const audioUrl = res.data.audioUrl;
          if (text) {
            setTranscribeError(null);
            setTranscripts(t => {
              const partAnswers = Array.isArray(t[capturedPartId]) ? t[capturedPartId] : [];
              const existingIndex = partAnswers.findIndex(a => a.questionId === capturedQuestionId);
              const newAnswers = [...partAnswers];
              if (existingIndex >= 0) {
                newAnswers[existingIndex] = { questionId: capturedQuestionId, text, audioUrl };
              } else {
                newAnswers.push({ questionId: capturedQuestionId, text, audioUrl });
              }
              return { ...t, [capturedPartId]: newAnswers };
            });
          } else {
            setTranscribeError('AI không nghe thấy rõ nội dung nói, vui lòng thử lại.');
          }
        } catch (e) {
          console.error('Transcription upload error:', e);
          if (isMountedRef.current) {
            setTranscribeError(e.response?.data?.message || e.response?.data?.error || e.message || 'Không thể kết nối dịch giọng nói AI. Vui lòng thử lại.');
          }
        } finally {
          if (mr._stopCounted) {
            mr._stopCounted = false;
            adjustPendingCount(capturedPartId, -1);
          }
        }
      };

      mediaRecorderRef.current = mr;
      mr.start(1000);
      setIsRecording(true);
    } catch (err) {
      stopWaveformAnalysis();
      isRecordingRef.current = false;
      setIsRecording(false);
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        showToast('Vui lòng cấp quyền truy cập microphone trong trình duyệt.', 'error');
      } else {
        showToast('Không thể bắt đầu ghi âm. Vui lòng kiểm tra microphone.', 'error');
      }
    }
  }, [forceCleanupAll, revokeAudioUrl, startWaveformAnalysis, stopWaveformAnalysis, setTranscripts, showToast, adjustPendingCount]);

  const pauseRecording = useCallback(() => {
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.pause();
      stopWaveformAnalysis();
    }
  }, [stopWaveformAnalysis]);

  const resumeRecording = useCallback(() => {
    if (mediaRecorderRef.current?.state === 'paused') {
      mediaRecorderRef.current.resume();
      if (streamRef.current) {
        startWaveformAnalysis(streamRef.current);
      }
    }
  }, [startWaveformAnalysis]);

  return {
    isRecording,
    isTranscribing,
    pendingTranscribingParts,
    // useFallback luôn là true — kept for API compat với SpeakingExam.jsx
    useFallback: true,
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
    resumeRecording,
  };
}
