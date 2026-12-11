import { useState, useEffect, useRef, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useUnsavedChanges, NAV_LEAVE_MSG } from '../../hooks/useUnsavedChanges'
import { useDraftPersistence } from '../../hooks/useDraftPersistence'
import { ConfirmDeleteModal, DraftBanner, DraftSavedHint, AdminListHeader, ThumbnailPicker } from '../../components/admin/contentPageUI'
import { useToast } from '../../context/ToastContext'
import ImageWithFallback from '../../components/common/ImageWithFallback'
import Select from '../../components/admin/Select'
import { fieldBase, fieldSm, labelBase, requiredMark } from '../../components/admin/formField'
import SearchField from '../../components/admin/SearchField'
import Pagination from '../../components/admin/Pagination'
import { AdminTableSkeleton } from '../../components/skeletons'
import FetchingDim from '../../components/admin/FetchingDim'
import { RotateCcw } from 'lucide-react'

import RichTextEditor from '../../components/RichTextEditor'
import {
  getWritingSamples, getWritingSample, createWritingSample, updateWritingSample, deleteWritingSample, uploadWritingSampleThumbnailFile,
  getSpeakingSamples, getSpeakingSample, createSpeakingSample, updateSpeakingSample, deleteSpeakingSample, uploadSpeakingSampleThumbnailFile,
} from '../../services/sampleService'

const BACKEND_URL = import.meta.env.VITE_API_URL?.replace(/\/api$/, '') || 'http://localhost:3001'
const resolveImg = (url) => !url ? null : url.startsWith('http') ? url : BACKEND_URL + url

// ─── PER-KIND CONFIG ─────────────────────────────────────────────────────────
// Toàn bộ khác biệt giữa Writing Samples và Speaking Samples được gom vào đây.
// Phần còn lại của component (state, handlers, draft-safety, upload-hướng-a,
// modal/hover/layout đã chuẩn hoá) dùng chung nguyên vẹn cho cả 2 loại.
const CONFIG = {
  writing: {
    services: {
      list: getWritingSamples, get: getWritingSample,
      create: createWritingSample, update: updateWritingSample,
      remove: deleteWritingSample, uploadThumb: uploadWritingSampleThumbnailFile,
    },
    draftKeyPrefix: 'draft_writing_sample_',
    listTitle: 'Writing Samples',
    addLabel: '+ Thêm mới',
    formTitleNew: 'Thêm Writing Sample mới',
    formTitleEdit: 'Chỉnh sửa Writing Sample',
    deleteTitle: 'Xóa bài Writing?',
    nameLabel: 'Tên bài',
    namePlaceholder: 'VD: Cambridge IELTS 19 — Task 1 Sample Answer',
    taskFieldLabel: 'Task',
    taskColHeader: 'Task / Dạng đề',
    tasks: [
      { value: '', label: '-- Task --' },
      { value: 'task1', label: 'Task 1' },
      { value: 'task2', label: 'Task 2' },
    ],
    taskLabels: { task1: 'Task 1', task2: 'Task 2' },
    examTypes: {
      task1: [
        { value: '', label: '-- Chọn dạng đề --' },
        { value: 'Line Graph', label: 'Line Graph' },
        { value: 'Bar Chart', label: 'Bar Chart' },
        { value: 'Pie Chart', label: 'Pie Chart' },
        { value: 'Mixed Charts', label: 'Mixed Charts' },
        { value: 'Table', label: 'Table' },
        { value: 'Process', label: 'Process' },
        { value: 'Map', label: 'Map' }
      ],
      task2: [
        { value: '', label: '-- Chọn dạng đề --' },
        { value: 'Opinion / Agree or Disagree Essay', label: 'Opinion / Agree or Disagree Essay' },
        { value: 'Discussion / Discuss Both Views Essay', label: 'Discussion / Discuss Both Views Essay' },
        { value: 'Advantages and Disadvantages Essay', label: 'Advantages and Disadvantages Essay' },
        { value: 'Problem and Solution Essay', label: 'Problem and Solution Essay' },
        { value: 'Two-Part Question / Direct Question Essay', label: 'Two-Part Question / Direct Question Essay' }
      ]
    },
    examTypePlaceholder: {
      task1: 'VD: Bar chart, Line graph, Pie chart, Map, Process diagram...',
      task2: 'VD: Opinion essay, Discussion essay, Problem-solution...',
      '':    'VD: Bar chart, Opinion essay...',
    },
    showTags: false,
    tagPlaceholder: 'VD: Task 1, Band 8.0... (Enter để thêm)',
    contentPlaceholder: 'Nhập nội dung bài mẫu Writing...',
    tagChipClass: 'bg-zinc-100 text-zinc-800 border border-zinc-200',
    tagChipCloseClass: 'text-zinc-500 hover:text-zinc-800',
    tagAddBtnClass: 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200',
    listChipStyle: { background: '#f4f4f5', color: '#18181b', border: '1px solid #e4e4e7' },
  },
  speaking: {
    services: {
      list: getSpeakingSamples, get: getSpeakingSample,
      create: createSpeakingSample, update: updateSpeakingSample,
      remove: deleteSpeakingSample, uploadThumb: uploadSpeakingSampleThumbnailFile,
    },
    draftKeyPrefix: 'draft_speaking_sample_',
    listTitle: 'Speaking Samples',
    addLabel: '+ Thêm mới',
    formTitleNew: 'Thêm Speaking Sample mới',
    formTitleEdit: 'Chỉnh sửa Speaking Sample',
    deleteTitle: 'Xóa bài Speaking?',
    nameLabel: 'Tên chủ đề',
    namePlaceholder: 'VD: Topic: Technology — Sample Answer Band 8',
    taskFieldLabel: 'Part',
    taskColHeader: 'Part / Dạng đề',
    tasks: [
      { value: '', label: '-- Part --' },
      { value: 'task1', label: 'Part 1' },
      { value: 'task2', label: 'Part 2' },
      { value: 'task3', label: 'Part 3' },
    ],
    taskLabels: { task1: 'Part 1', task2: 'Part 2', task3: 'Part 3' },
    examTypes: {
      task1: [
        { value: '', label: '-- Chọn chủ đề --' },
        { value: 'Personal Identification & Background', label: 'Personal Identification & Background' },
        { value: 'Leisure & Lifestyle', label: 'Leisure & Lifestyle' },
        { value: 'Everyday Consumer Habits & Environment', label: 'Everyday Consumer Habits & Environment' }
      ],
      task2: [
        { value: '', label: '-- Chọn chủ đề --' },
        { value: 'Describe a person', label: 'Describe a person' },
        { value: 'Describe a place', label: 'Describe a place' },
        { value: 'Describe an object', label: 'Describe an object' },
        { value: 'Describe an event/activity', label: 'Describe an event/activity' },
        { value: 'Describe an experience', label: 'Describe an experience' }
      ],
      task3: [
        { value: '', label: '-- Chọn chủ đề --' },
        { value: 'Technology', label: 'Technology' },
        { value: 'Environment', label: 'Environment' },
        { value: 'Education & Career', label: 'Education & Career' },
        { value: 'Culture & Society', label: 'Culture & Society' },
        { value: 'Media & Entertainment', label: 'Media & Entertainment' }
      ]
    },
    examTypePlaceholder: {
      task1: 'VD: Personal questions, Hobbies, Daily routine...',
      task2: 'VD: Describe a person, Describe a place, Describe an event...',
      task3: 'VD: Abstract discussion, Society, Technology, Environment...',
      '':    'VD: Describe a person, Abstract discussion...',
    },
    showTags: false,
    tagPlaceholder: 'VD: Part 2, Band 7.5... (Enter để thêm)',
    contentPlaceholder: 'Nhập nội dung bài mẫu Speaking (cue card, sample answer, tips...)',
    tagChipClass: 'bg-zinc-100 text-zinc-800 border border-zinc-200',
    tagChipCloseClass: 'text-zinc-500 hover:text-zinc-800',
    tagAddBtnClass: 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200',
    listChipStyle: { background: '#f4f4f5', color: '#18181b', border: '1px solid #e4e4e7' },
  },
}

const EMPTY_FORM = { title: '', level: '', examType: '', content: '', tagInput: '', tags: [], thumbnailUrl: null, thumbPreview: null, thumbFile: null }

// Chữ ký nội dung form (bỏ qua tagInput — chỉ là buffer gõ dở) để phát hiện thay đổi chưa lưu.
const formSig = (f) => JSON.stringify([f.title, f.level, f.examType, f.content, f.tags, f.thumbnailUrl, !!f.thumbFile])

export default function SampleManager({ kind }) {
  const { showToast } = useToast()
  const queryClient = useQueryClient()
  const cfg = CONFIG[kind]
  const svc = cfg.services
  const formatTask = (level) => cfg.taskLabels[level] || level || ''

  const { data: list = [], isPending, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['admin', 'samples', kind],
    queryFn: () => svc.list(),
    placeholderData: (prev) => prev,
  })
  const [view, setView] = useState('list')
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [delConfirm, setDelConfirm] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [loadingEditId, setLoadingEditId] = useState(null)
  const [isDirty, setIsDirty] = useState(false)
  const pristineRef = useRef('')

  // Search, filter & sort state
  const [search, setSearch] = useState('')
  const [filterLevel, setFilterLevel] = useState('all')
  const [sortBy, setSortBy] = useState('newest')

  // Reset filters when switching between Writing and Speaking
  useEffect(() => {
    setSearch('')
    setFilterLevel('all')
    setSortBy('newest')
  }, [kind])

  const levelOptions = useMemo(() => [
    { value: 'all', label: `Tất cả ${cfg.taskFieldLabel}` },
    ...cfg.tasks.filter(t => t.value).map(t => ({ value: t.value, label: t.label })),
  ], [cfg.taskFieldLabel, cfg.tasks])

  const filteredList = useMemo(() => {
    let res = list || []
    const q = search.trim().toLowerCase()
    if (q) {
      res = res.filter(item =>
        (item.title || '').toLowerCase().includes(q) ||
        (item.examType || '').toLowerCase().includes(q) ||
        (Array.isArray(item.tags) && item.tags.some(t => t.toLowerCase().includes(q)))
      )
    }
    if (filterLevel !== 'all') {
      res = res.filter(item => item.level === filterLevel)
    }

    return [...res].sort((a, b) => {
      if (sortBy === 'newest') return new Date(b.createdAt) - new Date(a.createdAt)
      if (sortBy === 'oldest') return new Date(a.createdAt) - new Date(b.createdAt)
      if (sortBy === 'name') return (a.title || '').localeCompare(b.title || '')
      return 0
    })
  }, [list, search, filterLevel, sortBy])

  const hasActiveFilter = Boolean(search.trim() || filterLevel !== 'all' || sortBy !== 'newest')
  const PAGE_SIZE = 10
  const [page, setPage] = useState(1)
  useEffect(() => { setPage(1) }, [kind, search, filterLevel, sortBy])
  const totalPages = Math.max(1, Math.ceil(filteredList.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const pagedList = useMemo(
    () => filteredList.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredList, safePage]
  )
  const resetFilters = () => {
    setSearch('')
    setFilterLevel('all')
    setSortBy('newest')
    setPage(1)
  }

  // Cảnh báo đóng tab / F5 khi form có thay đổi chưa lưu (in-app nav xử lý ở AdminLayout).
  useUnsavedChanges(view === 'form' && isDirty)

  // isDirty = form hiện tại khác snapshot lúc mở form (openAdd/openEdit đặt lại pristineRef).
  useEffect(() => {
    if (view !== 'form') return
    setIsDirty(formSig(form) !== pristineRef.current)
  }, [form, view])

  // BUG-14: Draft auto-save (restore khi mở form, autosave 2s khi có thay đổi).
  const draftKey = `${cfg.draftKeyPrefix}${editing?.id || 'new'}`
  const { draftBanner, setDraftBanner, draftSavedAt, clearDraft } =
    useDraftPersistence(draftKey, form, { enabled: view === 'form', dirty: isDirty })

  const handleCancelOrBack = () => {
    if (isDirty && !window.confirm(NAV_LEAVE_MSG)) return
    setIsDirty(false)
    setView('list')
  }

  useEffect(() => {
    setView('list')
    setEditing(null)
    setForm(EMPTY_FORM)
    setDelConfirm(null)
    setIsDirty(false)
    pristineRef.current = ''
  }, [kind])

  const openAdd = () => {
    pristineRef.current = formSig(EMPTY_FORM)
    setForm(EMPTY_FORM); setEditing(null); setIsDirty(false); setView('form')
  }

  const openEdit = async (item) => {
    if (loadingEditId !== null) return
    setLoadingEditId(item.id)
    try {
      const data = await svc.get(item.id)
      const next = { title: data.title, level: data.level || '', examType: data.examType || '', content: data.content || '', tagInput: '', tags: cfg.showTags ? (data.tags || []) : [], thumbnailUrl: data.thumbnailUrl, thumbPreview: resolveImg(data.thumbnailUrl), thumbFile: null }
      pristineRef.current = formSig(next)
      setForm(next)
      setEditing(data); setIsDirty(false); setView('form')
    } catch { showToast('Lỗi tải', 'error') }
    finally { setLoadingEditId(null) }
  }

  const addTag = () => {
    const t = form.tagInput.trim()
    if (!t || form.tags.includes(t)) { setForm(f => ({ ...f, tagInput: '' })); return }
    setForm(f => ({ ...f, tags: [...f.tags, t], tagInput: '' }))
  }

  const removeTag = (tag) => setForm(f => ({ ...f, tags: f.tags.filter(t => t !== tag) }))

  const handleSave = async () => {
    const plainContent = form.content.replace(/<[^>]*>/g, '').trim()
    const missing = []
    if (!form.title.trim()) missing.push(cfg.nameLabel)
    if (!form.level) missing.push(cfg.taskFieldLabel)
    if (!form.examType.trim()) missing.push('Dạng đề')
    if (!plainContent) missing.push('Nội dung bài mẫu')
    if (!form.thumbFile && !form.thumbnailUrl) missing.push('Ảnh bìa')

    if (missing.length > 0) {
      showToast(`Vui lòng nhập đầy đủ các mục còn thiếu: ${missing.join(', ')}`, 'error')
      return
    }
    setSaving(true)
    try {
      // ── Bước 1: upload ảnh mới (nếu có) TRƯỚC — record chỉ ghi khi file đã lên xong ──
      let thumbnailUrl = form.thumbnailUrl
      if (form.thumbFile) {
        const fd = new FormData(); fd.append('thumbnail', form.thumbFile)
        try {
          thumbnailUrl = (await svc.uploadThumb(fd)).url
        } catch (e) {
          showToast(e.response?.data?.message || 'Tải ảnh bìa lên thất bại. Bài chưa được lưu, vui lòng thử lại.', 'error')
          return
        }
      }

      // ── Bước 2: ghi record với URL đã có sẵn ──
      const body = {
        title: form.title.trim(), level: form.level || null, examType: form.examType.trim() || null,
        content: form.content, thumbnailUrl: thumbnailUrl || null,
        ...(cfg.showTags ? { tags: form.tags } : {}),
      }
      const saved = !editing ? await svc.create(body) : await svc.update(editing.id, body)

      // Cập nhật ngay cache danh sách để ảnh bìa mới hiển thị tức thì (không cần F5)
      if (saved && saved.id != null) {
        queryClient.setQueryData(['admin', 'samples', kind], (prev) => {
          if (!Array.isArray(prev)) return prev
          const exists = prev.some(item => item.id === saved.id)
          if (exists) return prev.map(item => (item.id === saved.id ? { ...item, ...saved } : item))
          return [saved, ...prev]
        })
      }
      try { localStorage.removeItem('__home_cache__') } catch {}

      setIsDirty(false); clearDraft(); setView('list')
      queryClient.invalidateQueries({ queryKey: ['admin', 'samples'] })
      queryClient.invalidateQueries({ queryKey: ['home'] })
    } catch (err) {
      showToast(err.response?.data?.message || 'Lỗi lưu', 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id) => {
    if (deleting) return
    setDeleting(true)
    try {
      await svc.remove(id)
      setDelConfirm(null)
      queryClient.invalidateQueries({ queryKey: ['admin', 'samples'] })
    }
    catch (err) { showToast(err.response?.data?.message || 'Lỗi xóa', 'error') }
    finally { setDeleting(false) }
  }

  if (view === 'form') {
    return (
        <div className="p-6 max-w-6xl mx-auto">
          <div className="flex items-center gap-3 mb-6">
            <button onClick={handleCancelOrBack} aria-label="Quay lại danh sách" className="text-zinc-500 hover:text-zinc-800 text-sm font-semibold transition">←</button>
            <h1 className="text-xl font-semibold text-zinc-900 tracking-tight">{editing ? cfg.formTitleEdit : cfg.formTitleNew}</h1>
          </div>

          {/* BUG-14: Draft banner */}
          <DraftBanner draft={draftBanner}
            onRestore={() => { setForm(draftBanner.data); setDraftBanner(null) }}
            onDismiss={clearDraft} />
          {!draftBanner && <DraftSavedHint at={draftSavedAt} />}

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
            <div className="flex flex-col gap-4">
              {/* Basic info */}
              <div className="bg-white rounded-2xl p-5 border border-zinc-200 shadow-xs">
                <div className="mb-3.5">
                  <label className={labelBase}>{cfg.nameLabel} <span className={requiredMark}>*</span></label>
                  <input value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
                    placeholder={cfg.namePlaceholder}
                    className={fieldBase} />
                </div>
                <div className="mb-3.5">
                  <label className="block text-xs font-medium text-zinc-700 mb-1.5">{cfg.taskFieldLabel} <span className={requiredMark}>*</span></label>
                  <Select
                    ariaLabel={cfg.taskFieldLabel}
                    value={form.level}
                    onChange={v => setForm(f => ({ ...f, level: v, examType: '' }))}
                    options={cfg.tasks}
                  />
                </div>
                <div className="mb-3.5">
                  <label className="block text-xs font-medium text-zinc-700 mb-1.5">Dạng đề <span className={requiredMark}>*</span></label>
                  {cfg.examTypes && cfg.examTypes[form.level] ? (
                    <Select
                      ariaLabel="Dạng đề"
                      value={form.examType}
                      onChange={v => setForm(f => ({ ...f, examType: v }))}
                      options={cfg.examTypes[form.level]}
                    />
                  ) : (
                    <input value={form.examType} onChange={e => setForm(f => ({ ...f, examType: e.target.value }))}
                      placeholder={cfg.examTypePlaceholder[form.level] || cfg.examTypePlaceholder['']}
                      className={fieldBase} />
                  )}
                </div>
                {/* Tags */}
                {cfg.showTags && (
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 mb-1.5">Tags</label>
                    <div className="flex flex-wrap gap-1.5 mb-2">
                      {form.tags.map(t => (
                        <span key={t} className={`inline-flex items-center gap-1 ${cfg.tagChipClass} rounded-full px-2 py-0.5 text-[11px] font-medium`}>
                          {t}
                          <button onClick={() => removeTag(t)} aria-label={`Xóa tag ${t}`} className={`bg-transparent border-0 cursor-pointer ${cfg.tagChipCloseClass} text-xs leading-none`}>×</button>
                        </span>
                      ))}
                    </div>
                    <div className="flex gap-1.5">
                      <input value={form.tagInput} onChange={e => setForm(f => ({ ...f, tagInput: e.target.value }))}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTag() } }}
                        placeholder={cfg.tagPlaceholder}
                        className={`${fieldSm} flex-1`} />
                      <button onClick={addTag} className={`px-3 py-1.5 rounded-lg ${cfg.tagAddBtnClass} text-xs font-medium`}>+ Thêm</button>
                    </div>
                  </div>
                )}
              </div>

              {/* Rich text content */}
              <div className="bg-white rounded-2xl p-5 border border-zinc-200 shadow-xs">
                <label className="block text-xs font-medium text-zinc-700 mb-2">Nội dung bài mẫu <span className={requiredMark}>*</span></label>
                <RichTextEditor value={form.content} onChange={html => setForm(f => ({ ...f, content: html }))}
                  maxHeight={520}
                  placeholder={cfg.contentPlaceholder} />
              </div>
            </div>

            <div className="flex flex-col gap-3 lg:sticky lg:top-6 lg:self-start">
              <div className="bg-white rounded-2xl p-5 border border-zinc-200 shadow-xs">
                <ThumbnailPicker
                  required
                  preview={form.thumbPreview}
                  onSelect={file => setForm(prev => ({ ...prev, thumbFile: file, thumbPreview: URL.createObjectURL(file) }))}
                  onClear={() => setForm(f => ({ ...f, thumbFile: null, thumbPreview: null, thumbnailUrl: null }))}
                />
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={handleCancelOrBack} className="flex-1 px-3.5 py-2 rounded-lg border border-zinc-200 text-xs text-zinc-700 hover:bg-zinc-50 font-medium transition">Hủy</button>
                <button onClick={handleSave} disabled={saving} className="flex-1 px-3.5 py-2 rounded-lg bg-zinc-900 text-white text-xs font-medium hover:bg-zinc-800 transition disabled:opacity-50 shadow-xs">{saving ? 'Đang lưu...' : 'Lưu'}</button>
              </div>
            </div>
          </div>
        </div>
    )
  }

  return (
    <>
      <div className="p-6 max-w-6xl mx-auto">
        <AdminListHeader title={cfg.listTitle} onAdd={openAdd} addLabel={cfg.addLabel} />

        {/* Search & filter bar */}
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <label htmlFor="sample-manager-search" className="sr-only">Tìm kiếm</label>
          <SearchField
            id="sample-manager-search"
            className="flex-1 min-w-[160px]"
            placeholder={kind === 'writing' ? 'Tìm theo tên bài mẫu hoặc dạng đề...' : 'Tìm theo chủ đề hoặc dạng đề...'}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          <label htmlFor="sample-manager-level" className="sr-only">Lọc theo {cfg.taskFieldLabel}</label>
          <Select
            pill
            id="sample-manager-level"
            className="w-[168px] min-w-[168px] shrink-0"
            value={filterLevel}
            onChange={setFilterLevel}
            options={levelOptions}
          />
          <label htmlFor="sample-manager-sort" className="sr-only">Sắp xếp</label>
          <Select
            pill
            id="sample-manager-sort"
            className="w-[168px] min-w-[168px] shrink-0"
            value={sortBy}
            onChange={setSortBy}
            options={[
              { value: 'newest', label: 'Mới nhất' },
              { value: 'oldest', label: 'Cũ nhất' },
              { value: 'name', label: 'Tên A→Z' },
            ]}
          />
          <button
            type="button"
            onClick={resetFilters}
            className="h-9 px-3.5 text-xs font-medium border border-zinc-200 rounded-full transition flex items-center gap-1.5 shrink-0 bg-white text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 shadow-2xs cursor-pointer"
            title="Đặt lại bộ lọc"
          >
            <RotateCcw className="w-3.5 h-3.5 text-zinc-400" />
            <span>Reset</span>
          </button>
        </div>

        {hasActiveFilter && (
          <p className="text-[11px] text-zinc-500 mb-3">{filteredList.length} bài mẫu khớp bộ lọc</p>
        )}

        {isPending && list.length === 0 ? (
          <AdminTableSkeleton firstColType="thumbnail" rows={6} cols={6} />
        ) : isError ? (
          <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
            <p>{error?.response?.data?.message || error?.message || 'Không tải được danh sách bài mẫu.'}</p>
            <button type="button" onClick={() => refetch()} className="mt-3 rounded-full border border-red-300 px-3 py-1.5 font-medium">Thử tải lại</button>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-zinc-200 overflow-hidden shadow-xs">
            {list.length === 0 ? (
              <div className="p-10 text-center text-xs text-zinc-400">Chưa có bài mẫu nào.</div>
            ) : filteredList.length === 0 ? (
              <div className="p-10 text-center text-xs text-zinc-400">
                <p>Không tìm thấy bài mẫu nào khớp với bộ lọc.</p>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="mt-2.5 px-3 py-1.5 rounded-lg border border-zinc-200 text-zinc-600 font-medium hover:bg-zinc-50 transition text-xs cursor-pointer"
                >
                  Reset bộ lọc
                </button>
              </div>
            ) : (
              <FetchingDim isFetching={isFetching && list.length > 0}>
              <div className="overflow-x-auto">
              <table className="rtable w-full">
                <thead><tr className="border-b border-zinc-200 bg-zinc-50">
                  <th className="px-4 py-3 text-left text-xs font-semibold text-zinc-500 w-16">Ảnh</th>
                  <th className="min-w-[10rem] px-4 py-3 text-left text-xs font-semibold text-zinc-500">Tên bài</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-zinc-500 hidden sm:table-cell">{cfg.taskColHeader}</th>
                  {cfg.showTags && <th className="px-4 py-3 text-left text-xs font-semibold text-zinc-500 hidden sm:table-cell">Tags</th>}
                  <th className="px-4 py-3 text-left text-xs font-semibold text-zinc-500 hidden sm:table-cell">Ngày tạo</th>
                  <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-zinc-500 ">HÀNH ĐỘNG</th>
                </tr></thead>
                <tbody>
                  {pagedList.map(item => (
                    <tr key={item.id} className="border-b border-zinc-100 hover:bg-zinc-50 transition">
                      <td className="rt-thumb px-4 py-3">
                        <div style={{ width: 60, height: 40, borderRadius: 8, overflow: 'hidden', background: '#f4f4f5', border: '1px solid #e4e4e7', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <ImageWithFallback
                            src={resolveImg(item.thumbnailUrl)}
                            alt={item.title || 'Thumbnail'}
                          />
                        </div>
                      </td>
                      <td className="rt-main px-4 py-3 text-sm font-medium text-zinc-900">{item.title}</td>
                      <td data-label={cfg.taskColHeader} className="px-4 py-3 hidden sm:table-cell">
                        <div style={{ display: 'flex', flexWrap: 'nowrap', gap: 4, alignItems: 'center', whiteSpace: 'nowrap' }}>
                          {item.level && (
                            <span style={{ fontSize: 11, background: cfg.listChipStyle.background, color: cfg.listChipStyle.color, borderRadius: 6, padding: '2px 8px', fontWeight: 600, border: '1px solid #e4e4e7' }}>
                              {formatTask(item.level)}
                            </span>
                          )}
                          {item.examType && (
                            <span style={{ fontSize: 11, background: '#ffffff', color: '#52525b', borderRadius: 6, padding: '2px 8px', border: '1px solid #e4e4e7' }}>
                              {item.examType}
                            </span>
                          )}
                        </div>
                      </td>
                      {cfg.showTags && <td data-label="Tags" className="px-4 py-3 hidden sm:table-cell"><div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>{(item.tags || []).map(t => <span key={t} style={{ fontSize: 11, background: cfg.listChipStyle.background, color: cfg.listChipStyle.color, borderRadius: 6, padding: '2px 8px', border: '1px solid #e4e4e7' }}>{t}</span>)}</div></td>}
                      <td data-label="Ngày tạo" className="px-4 py-3 text-sm text-zinc-500 hidden sm:table-cell">{new Date(item.createdAt).toLocaleDateString('vi-VN')}</td>
                      <td className="rt-actions px-4 py-3"><div className="flex items-center justify-end gap-2">
                        <button onClick={() => openEdit(item)} disabled={loadingEditId !== null} className="h-8 px-3.5 rounded-full border border-zinc-200 text-xs font-medium text-zinc-700 hover:bg-zinc-100 transition shadow-2xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">Sửa</button>
                        <button onClick={() => setDelConfirm(item.id)} disabled={loadingEditId !== null} className="h-8 px-3.5 rounded-full border border-zinc-200 text-xs font-medium text-red-500 hover:bg-red-50 hover:border-red-200 transition shadow-2xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">Xóa</button>
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
              <Pagination
                page={safePage}
                pages={totalPages}
                onChange={setPage}
                summary={`Trang ${safePage} / ${totalPages} · ${filteredList.length} bài mẫu`}
              />
              </FetchingDim>
            )}
          </div>
        )}
      </div>
      <ConfirmDeleteModal
        open={!!delConfirm}
        title={cfg.deleteTitle}
        onCancel={() => setDelConfirm(null)}
        onConfirm={() => handleDelete(delConfirm)}
        loading={deleting}
      />
    </>
  )
}
