import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { ageAt, formatDate, isIsoDate, monthNames } from './dateUtils'
import { cloudConfigured, currentSession, downloadDocument, signInWithPassword, signOut, supabase, uploadDocument } from './cloud'
import { COLORS, initialDocument } from './initialData'
import { loadLocalDocument, saveLocalDocument } from './localDb'
import type { Character, TimelineDocument, TimelineEvent } from './types'
import './styles.css'

type Tab = 'characters' | 'events' | 'settings'
type Notice = { kind: 'ok' | 'error'; text: string } | null
type SyncState = 'local' | 'loading' | 'saving' | 'synced' | 'offline' | 'error'

type TimelinePlacement = {
  event: TimelineEvent
  lane: number
  start: number
  end: number
}

function freshId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`
}

function syncStorageKey(userId: string): string {
  return `age-timeline:last-synced-at:${userId}`
}

function readLastSyncedAt(userId: string): string | null {
  try {
    return window.localStorage.getItem(syncStorageKey(userId))
  } catch {
    return null
  }
}

function rememberSyncedAt(userId: string, updatedAt: string): void {
  try {
    window.localStorage.setItem(syncStorageKey(userId), updatedAt)
  } catch {
    // Синхронизация продолжает работать, даже если браузер запретил localStorage.
  }
}

function normalizeDocument(value: unknown): TimelineDocument {
  if (!value || typeof value !== 'object') throw new Error('Файл не содержит объект временной линии')
  const candidate = value as Partial<TimelineDocument>
  if (!Array.isArray(candidate.characters) || !Array.isArray(candidate.events)) {
    throw new Error('В файле отсутствуют списки characters или events')
  }

  const characters = candidate.characters.map((item, index) => {
    if (!item?.name || !isIsoDate(item.birthDate)) throw new Error(`Некорректный персонаж №${index + 1}`)
    return { id: item.id || freshId('character'), name: item.name, birthDate: item.birthDate, color: item.color || COLORS[index % COLORS.length] }
  })
  const events = candidate.events.map((item, index) => {
    if (!item?.name || !isIsoDate(item.date)) throw new Error(`Некорректное событие №${index + 1}`)
    const endDate = item.endDate && isIsoDate(item.endDate) && item.endDate > item.date ? item.endDate : undefined
    return { id: item.id || freshId('event'), name: item.name, date: item.date, endDate, description: item.description || '', color: item.color || COLORS[index % COLORS.length] }
  })

  return {
    version: 1,
    title: candidate.title || 'Таймлайн',
    startYear: Number.isInteger(candidate.startYear) ? Number(candidate.startYear) : 2024,
    yearRange: Number.isInteger(candidate.yearRange) ? Math.max(1, Number(candidate.yearRange)) : 30,
    updatedAt: typeof candidate.updatedAt === 'string' && !Number.isNaN(Date.parse(candidate.updatedAt))
      ? candidate.updatedAt
      : new Date(0).toISOString(),
    characters,
    events
  }
}

function datePositionInYear(value: string, year: number): number {
  const yearStart = Date.UTC(year, 0, 1)
  const nextYear = Date.UTC(year + 1, 0, 1)
  const [dateYear, month, day] = value.split('-').map(Number)
  const timestamp = Date.UTC(dateYear, month - 1, day)
  return Math.max(0, Math.min(100, ((timestamp - yearStart) / (nextYear - yearStart)) * 100))
}

function placeInLanes(events: TimelineEvent[], year: number, ranges: boolean): TimelinePlacement[] {
  const placements = events
    .map((event) => ({
      event,
      lane: 0,
      start: datePositionInYear(event.date, year),
      end: datePositionInYear(event.endDate ?? event.date, year)
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end)
  const laneEnds: number[] = []

  for (const [index, placement] of placements.entries()) {
    const clearance = ranges ? 2 : 4.5
    if (ranges) {
      const lane = laneEnds.findIndex((lastEnd) => placement.start > lastEnd + clearance)
      placement.lane = lane === -1 ? laneEnds.length : lane
    } else {
      const preferredLane = index % 3
      const baseLanes = [preferredLane, (preferredLane + 1) % 3, (preferredLane + 2) % 3]
      const lane = baseLanes.find((candidate) => laneEnds[candidate] === undefined || placement.start > laneEnds[candidate] + clearance)
      placement.lane = lane ?? laneEnds.length
    }
    laneEnds[placement.lane] = ranges ? placement.end : placement.start
  }
  return placements
}

function Icon({ name, size = 20 }: { name: 'plus' | 'download' | 'upload' | 'settings' | 'users' | 'sparkle' | 'chevron' | 'trash' | 'close'; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  if (name === 'plus') return <svg {...common}><path d="M12 5v14M5 12h14" /></svg>
  if (name === 'download') return <svg {...common}><path d="M12 3v12M7 10l5 5 5-5M5 21h14" /></svg>
  if (name === 'upload') return <svg {...common}><path d="M12 15V3M7 8l5-5 5 5M5 21h14" /></svg>
  if (name === 'settings') return <svg {...common}><path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z" /><path d="m19 13 .1-1-.1-1 2-1.4-2-3.4-2.4 1a8 8 0 0 0-1.7-1L14.6 3h-5.2l-.3 3.2a8 8 0 0 0-1.7 1L5 6.2 3 9.6 5 11a8 8 0 0 0 0 2l-2 1.4L5 17.8l2.4-1a8 8 0 0 0 1.7 1l.3 3.2h5.2l.3-3.2a8 8 0 0 0 1.7-1l2.4 1 2-3.4-2-1.4Z" /></svg>
  if (name === 'users') return <svg {...common}><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 6.5a2.5 2.5 0 0 1 0 5M17 14a4.5 4.5 0 0 1 3.5 4" /></svg>
  if (name === 'sparkle') return <svg {...common}><path d="m12 2 1.7 6.3L20 10l-6.3 1.7L12 18l-1.7-6.3L4 10l6.3-1.7L12 2Z" /><path d="m19 16 .7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7L19 16Z" /></svg>
  if (name === 'chevron') return <svg {...common}><path d="m9 6 6 6-6 6" /></svg>
  if (name === 'trash') return <svg {...common}><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5" /></svg>
  return <svg {...common}><path d="M6 6l12 12M18 6 6 18" /></svg>
}

function App() {
  const [document, setDocument] = useState<TimelineDocument>(initialDocument)
  const [hydrated, setHydrated] = useState(false)
  const [selectedYear, setSelectedYear] = useState(initialDocument.startYear)
  const [selectedMonth, setSelectedMonth] = useState(1)
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('characters')
  const [editorOpen, setEditorOpen] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [userEmail, setUserEmail] = useState<string | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const [cloudReady, setCloudReady] = useState(false)
  const [syncState, setSyncState] = useState<SyncState>('local')
  const [loadRetry, setLoadRetry] = useState(0)
  const [saveRetry, setSaveRetry] = useState(0)
  const importRef = useRef<HTMLInputElement>(null)
  const documentRef = useRef(document)
  const cloudLoadRequestRef = useRef(0)
  const lastUploadedAtRef = useRef<string | null>(null)
  const uploadQueueRef = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    documentRef.current = document
  }, [document])

  useEffect(() => {
    loadLocalDocument()
      .then((saved) => {
        const normalized = normalizeDocument(saved)
        setDocument(normalized)
        setSelectedYear(normalized.startYear)
      })
      .catch((error: Error) => setNotice({ kind: 'error', text: `Не удалось прочитать локальные данные: ${error.message}` }))
      .finally(() => setHydrated(true))
  }, [])

  useEffect(() => {
    if (!hydrated) return
    const timer = window.setTimeout(() => {
      saveLocalDocument(document).catch((error: Error) => setNotice({ kind: 'error', text: `Ошибка локального сохранения: ${error.message}` }))
    }, 250)
    return () => window.clearTimeout(timer)
  }, [document, hydrated])

  useEffect(() => {
    if (!supabase) return
    const applySession = (session: Awaited<ReturnType<typeof currentSession>>) => {
      setUserEmail(session?.user.email ?? null)
      setUserId(session?.user.id ?? null)
      if (!session) {
        setCloudReady(false)
        setSyncState('local')
        lastUploadedAtRef.current = null
      }
    }
    currentSession().then(applySession).catch(() => undefined)
    const { data } = supabase.auth.onAuthStateChange((_event, session) => applySession(session))
    return () => data.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    const retryWhenOnline = () => {
      if (cloudReady) setSaveRetry((current) => current + 1)
      else setLoadRetry((current) => current + 1)
    }
    window.addEventListener('online', retryWhenOnline)
    return () => window.removeEventListener('online', retryWhenOnline)
  }, [cloudReady])

  useEffect(() => {
    if (!hydrated || !userId) return

    const requestId = ++cloudLoadRequestRef.current
    setCloudReady(false)
    setSyncState(navigator.onLine ? 'loading' : 'offline')

    void (async () => {
      try {
        const remote = await downloadDocument()
        if (cloudLoadRequestRef.current !== requestId) return

        if (remote) {
          const normalized = normalizeDocument(remote)
          const local = documentRef.current
          const lastSyncedAt = readLastSyncedAt(userId)
          const localHasPendingChanges = Boolean(lastSyncedAt && local.updatedAt !== lastSyncedAt)
          const localIsNewer = Date.parse(local.updatedAt) > Date.parse(normalized.updatedAt)

          if (localHasPendingChanges && localIsNewer) {
            await uploadDocument(local)
            if (cloudLoadRequestRef.current !== requestId) return
            lastUploadedAtRef.current = local.updatedAt
            rememberSyncedAt(userId, local.updatedAt)
          } else {
            lastUploadedAtRef.current = normalized.updatedAt
            rememberSyncedAt(userId, normalized.updatedAt)
            setDocument(normalized)
            setSelectedYear(normalized.startYear)
            setSelectedEventId(null)
          }
        } else {
          const firstCloudCopy = { ...documentRef.current, updatedAt: new Date().toISOString() }
          await uploadDocument(firstCloudCopy)
          if (cloudLoadRequestRef.current !== requestId) return
          lastUploadedAtRef.current = firstCloudCopy.updatedAt
          rememberSyncedAt(userId, firstCloudCopy.updatedAt)
          setDocument(firstCloudCopy)
        }

        setCloudReady(true)
        setSyncState('synced')
      } catch (error) {
        if (cloudLoadRequestRef.current !== requestId) return
        setSyncState(navigator.onLine ? 'error' : 'offline')
        setNotice({
          kind: 'error',
          text: `Не удалось загрузить данные из Supabase: ${error instanceof Error ? error.message : 'неизвестная ошибка'}`
        })
      }
    })()

    return () => {
      if (cloudLoadRequestRef.current === requestId) cloudLoadRequestRef.current += 1
    }
  }, [hydrated, loadRetry, userId])

  useEffect(() => {
    if (!hydrated || !userId || !cloudReady || document.updatedAt === lastUploadedAtRef.current) return

    const snapshot = document
    const timer = window.setTimeout(() => {
      setSyncState(navigator.onLine ? 'saving' : 'offline')
      const upload = uploadQueueRef.current
        .catch(() => undefined)
        .then(() => uploadDocument(snapshot))
      uploadQueueRef.current = upload.catch(() => undefined)

      upload
        .then(() => {
          lastUploadedAtRef.current = snapshot.updatedAt
          rememberSyncedAt(userId, snapshot.updatedAt)
          if (documentRef.current.updatedAt === snapshot.updatedAt) setSyncState('synced')
        })
        .catch(() => {
          if (documentRef.current.updatedAt === snapshot.updatedAt) {
            setSyncState(navigator.onLine ? 'error' : 'offline')
          }
        })
    }, 900)

    return () => window.clearTimeout(timer)
  }, [cloudReady, document, hydrated, saveRetry, userId])

  const years = useMemo(
    () => Array.from({ length: document.yearRange }, (_, index) => document.startYear + index),
    [document.startYear, document.yearRange]
  )

  const visibleEvents = useMemo(
    () => {
      const yearStart = `${selectedYear}-01-01`
      const yearEnd = `${selectedYear}-12-31`
      return document.events
        .filter((event) => event.date <= yearEnd && (event.endDate ?? event.date) >= yearStart)
        .sort((a, b) => a.date.localeCompare(b.date))
    },
    [document.events, selectedYear]
  )
  const timelineLayout = useMemo(() => {
    const ranged = placeInLanes(visibleEvents.filter((event) => Boolean(event.endDate)), selectedYear, true)
    const points = placeInLanes(visibleEvents.filter((event) => !event.endDate), selectedYear, false)
    const rangeLanes = Math.max(0, ...ranged.map((placement) => placement.lane + 1))
    const pointLanes = Math.max(0, ...points.map((placement) => placement.lane + 1))
    const pointTop = 18
    const durationTop = pointTop + pointLanes * 25 + 14
    const monthTop = durationTop + rangeLanes * 27 + 18
    return { ranged, points, rangeLanes, pointTop, durationTop, monthTop, height: monthTop + 48 }
  }, [visibleEvents, selectedYear])

  const selectedEvent = document.events.find((event) => event.id === selectedEventId) ?? null

  function openEditor(nextTab: Tab) {
    setTab(nextTab)
    setEditorOpen(true)
  }

  function updateDocument(updater: (current: TimelineDocument) => TimelineDocument) {
    setDocument((current) => ({ ...updater(current), updatedAt: new Date().toISOString() }))
  }

  function notify(kind: 'ok' | 'error', text: string) {
    setNotice({ kind, text })
    window.setTimeout(() => setNotice(null), 4500)
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' })
    const href = URL.createObjectURL(blob)
    const anchor = window.document.createElement('a')
    anchor.href = href
    anchor.download = `age-timeline-${new Date().toISOString().slice(0, 10)}.json`
    anchor.click()
    URL.revokeObjectURL(href)
    notify('ok', 'Резервная копия сохранена')
  }

  async function importJson(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const imported = { ...normalizeDocument(JSON.parse(await file.text())), updatedAt: new Date().toISOString() }
      if (!window.confirm('Заменить текущую временную линию данными из файла?')) return
      setDocument(imported)
      setSelectedYear(imported.startYear)
      setSelectedEventId(null)
      notify('ok', 'Данные импортированы')
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Не удалось импортировать файл')
    }
  }

  async function handlePasswordLogin(event: FormEvent) {
    event.preventDefault()
    try {
      await signInWithPassword(email.trim(), password)
      setPassword('')
      notify('ok', 'Вход выполнен — загружаю данные из Supabase')
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Не удалось войти в Supabase')
    }
  }

  const syncLabel = !userEmail
    ? 'Сохранено локально'
    : syncState === 'local'
      ? 'Подготовка синхронизации…'
    : syncState === 'loading'
      ? 'Загрузка из облака…'
      : syncState === 'saving'
        ? 'Сохраняю…'
        : syncState === 'synced'
          ? 'Синхронизировано'
          : syncState === 'offline'
            ? 'Офлайн — сохранено локально'
            : 'Ошибка синхронизации'

  const tabs = [
    { id: 'characters' as const, label: 'Герои', icon: 'users' as const },
    { id: 'events' as const, label: 'События', icon: 'sparkle' as const },
    { id: 'settings' as const, label: 'Проект', icon: 'settings' as const },
  ]

  return (
    <div className="app-shell">
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />
      <div className="stars stars-one">✦　·　✧　·　✦</div>
      <div className="stars stars-two">·　✦　·　✧　·</div>

      <header className="app-header glass">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <span className="brand-star">✦</span>
            <span className="brand-orbit" />
          </div>
          <div className="brand-copy">
            <p className="eyebrow">CHRONICLE OF</p>
            <input
              className="title-input"
              aria-label="Название временной линии"
              value={document.title}
              onChange={(event) => updateDocument((current) => ({ ...current, title: event.target.value }))}
            />
            <span className="brand-subtitle">личная летопись во времени</span>
          </div>
        </div>

        <div className="header-actions">
          <span className="save-state"><span className={`status-dot ${syncState}`} />{syncLabel}</span>
          <button className="icon-button" title="Импорт" aria-label="Импорт" onClick={() => importRef.current?.click()}>
            <Icon name="upload" size={18} />
          </button>
          <button className="icon-button" title="Экспорт" aria-label="Экспорт" onClick={exportJson}>
            <Icon name="download" size={18} />
          </button>
          <input ref={importRef} className="visually-hidden" type="file" accept="application/json,.json" onChange={importJson} />
        </div>
      </header>

      {notice && <div className={`notice glass ${notice.kind}`} role="status">{notice.text}</div>}

      <main className="portrait-layout">
        <section className="timeline-column">
          <div className="date-card glass">
            <div className="date-select">
              <span className="eyebrow">Выбрать год</span>
              <select value={selectedYear} onChange={(event) => { setSelectedYear(Number(event.target.value)); setSelectedEventId(null) }}>
                {years.map((year) => <option key={year}>{year}</option>)}
              </select>
            </div>

            <div className="date-center">
              <span className="date-month">{monthNames[selectedMonth - 1]}</span>
              <strong>{selectedYear}</strong>
            </div>

            <div className="moon" aria-hidden="true">
              <span />
            </div>
          </div>

          <section className="timeline-card glass" aria-label={`События за ${selectedYear} год`}>
            <div className="section-heading">
              <div>
                <p className="eyebrow">ХРОНОЛОГИЯ</p>
                <h2> {selectedYear}</h2>
              </div>
              <span className="event-count">{visibleEvents.length} {visibleEvents.length === 1 ? 'событие' : 'событий'}</span>
            </div>

            <div className="timeline-scroll">
              <div className="timeline-track" style={{ height: `${timelineLayout.height}px` }}>
                <div className="timeline-line" style={{ top: `${timelineLayout.monthTop + 11}px` }} />

                {timelineLayout.points.map(({ event, lane, start }) => {
                  const pointY = timelineLayout.pointTop + lane * 25
                  return (
                    <button
                      key={event.id}
                      className={`event-marker ${selectedEventId === event.id ? 'selected' : ''}`}
                      style={{
                        left: `${start}%`,
                        top: `${pointY}px`,
                        '--event-color': event.color,
                        '--tail-height': `${timelineLayout.monthTop + 11 - pointY}px`
                      } as React.CSSProperties}
                      onClick={() => setSelectedEventId(selectedEventId === event.id ? null : event.id)}
                      aria-label={`${event.name}, ${formatDate(event.date)}`}
                    >
                      <span />
                    </button>
                  )
                })}

                {timelineLayout.ranged.map(({ event, lane, start, end }) => (
                  <button
                    key={event.id}
                    className={`duration-event ${selectedEventId === event.id ? 'selected' : ''}`}
                    style={{
                      left: `${start}%`,
                      width: `${Math.max(2, end - start)}%`,
                      top: `${timelineLayout.durationTop + lane * 27}px`,
                      '--event-color': event.color
                    } as React.CSSProperties}
                    onClick={() => setSelectedEventId(selectedEventId === event.id ? null : event.id)}
                    aria-label={`${event.name}, с ${formatDate(event.date)} по ${formatDate(event.endDate!)}`}
                  >
                    <span>{event.name}</span>
                  </button>
                ))}

                {monthNames.map((month, index) => (
                  <button
                    className={`month-tick ${selectedMonth === index + 1 ? 'active' : ''}`}
                    style={{ left: `${(index / 11) * 100}%`, top: `${timelineLayout.monthTop}px` }}
                    key={month}
                    onClick={() => setSelectedMonth(index + 1)}
                    aria-label={`Выбрать ${month}`}
                  >
                    <i />
                    <span>{month.slice(0, 3)}</span>
                  </button>
                ))}
              </div>
            </div>

            {selectedEvent ? (
              <div className="event-card">
                <span className="color-chip" style={{ background: selectedEvent.color }} />
                <div className="event-card-main">
                  <small>{selectedEvent.endDate ? `${formatDate(selectedEvent.date)} — ${formatDate(selectedEvent.endDate)}` : formatDate(selectedEvent.date)}</small>
                  <strong>{selectedEvent.name}</strong>
                  <p>{selectedEvent.description || 'Описание не добавлено'}</p>
                </div>
                <button className="round-action" aria-label="Редактировать событие" onClick={() => openEditor('events')}>
                  <Icon name="chevron" size={18} />
                </button>
              </div>
            ) : (
              <div className="timeline-tip">
                <Icon name="sparkle" size={16} />
                <span>Выберите светящуюся точку, чтобы раскрыть событие.</span>
              </div>
            )}
          </section>

          <section className="ages-section">
            <div className="section-heading compact">
              <div>
                <p className="eyebrow">ВОЗРАСТ НА</p>
                <h2>{monthNames[selectedMonth - 1]} {selectedYear}</h2>
              </div>
            </div>

            <div className="age-grid">
              {document.characters.map((character) => (
                <article className="age-card glass" key={character.id}>
                  <span className="character-color" style={{ background: character.color }} />
                  <div className="age-info">
                    <h3>{character.name}</h3>
                    <p>{formatDate(character.birthDate)}</p>
                  </div>
                  <div className="age-value">
                    <strong>{ageAt(character.birthDate, selectedYear, selectedMonth)}</strong>
                  </div>
                </article>
              ))}
              {document.characters.length === 0 && (
                <div className="empty-state glass">
                  <Icon name="users" size={22} />
                  <p>Добавьте первого героя в редакторе.</p>
                </div>
              )}
            </div>
          </section>
        </section>

        {editorOpen && <button className="editor-backdrop" aria-label="Закрыть редактор" onClick={() => setEditorOpen(false)} />}
        <aside className={`editor-card glass ${editorOpen ? 'open' : ''}`}>
          <div className="editor-top">
            <div>
              <p className="eyebrow">РЕДАКТОР</p>
              <h2>{tab === 'characters' ? 'Герои' : tab === 'events' ? 'События' : 'Проект'}</h2>
            </div>
            <span className="editor-symbol">✧</span>
            <button className="editor-close" aria-label="Закрыть редактор" onClick={() => setEditorOpen(false)}><Icon name="close" size={19} /></button>
          </div>

          <nav className="tabs" aria-label="Редактор">
            {tabs.map((item) => (
              <button key={item.id} className={tab === item.id ? 'active' : ''} onClick={() => setTab(item.id)}>
                <Icon name={item.icon} size={17} />
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          <div className="editor-content">
            {tab === 'characters' && <CharacterEditor items={document.characters} onChange={(characters) => updateDocument((current) => ({ ...current, characters }))} />}
            {tab === 'events' && <EventEditor items={document.events} selectedId={selectedEventId} onSelect={setSelectedEventId} onChange={(events) => updateDocument((current) => ({ ...current, events }))} />}
            {tab === 'settings' && (
              <div className="form-stack">
                <div><p className="eyebrow">ДИАПАЗОН</p><h3>Настройки проекта</h3></div>
                <label><span>Первый год</span><input type="number" min="1" max="9999" value={document.startYear} onChange={(event) => updateDocument((current) => ({ ...current, startYear: Number(event.target.value) }))} /></label>
                <label><span>Количество лет</span><input type="number" min="1" max="200" value={document.yearRange} onChange={(event) => updateDocument((current) => ({ ...current, yearRange: Math.max(1, Number(event.target.value)) }))} /></label>
                <p className="help-text">Периодически делайте экспорт JSON.</p>
                <div className="section-divider" />
                <div><p className="eyebrow">SUPABASE</p><h3>Облачная копия</h3></div>
                {!cloudConfigured ? (
                  <div className="setup-box"><strong>Облако не подключено</strong><p>Создайте файл <code>.env.local</code> по инструкции из README и перезапустите приложение.</p></div>
                ) : userEmail ? (
                  <>
                    <div className="account-card"><span className={`status-dot ${syncState}`} /><div><small>{syncLabel}</small><strong>{userEmail}</strong></div></div>
                    {(syncState === 'error' || syncState === 'offline') && (
                      <button className="button secondary" onClick={() => cloudReady ? setSaveRetry((current) => current + 1) : setLoadRetry((current) => current + 1)}>Повторить синхронизацию</button>
                    )}
                    <button className="text-button danger" onClick={() => signOut().catch((error: Error) => notify('error', error.message))}>Выйти</button>
                    <p className="help-text">После входа облачная копия загружается автоматически. Все дальнейшие изменения сохраняются в Supabase и локально на устройстве.</p>
                  </>
                ) : (
                  <form className="form-stack" onSubmit={handlePasswordLogin}>
                    <p className="help-text">Войдите с помощью почты и пароля</p>
                    <label><span>Email</span><input type="email" autoComplete="username" required placeholder="author@example.com" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
                    <label><span>Пароль</span><input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
                    <button className="button primary" type="submit">Войти в Supabase</button>
                  </form>
                )}
              </div>
            )}
          </div>
        </aside>
      </main>

      <nav className="mobile-tabs glass" aria-label="Основная навигация">
        {tabs.map((item) => (
          <button
            key={item.id}
            className={editorOpen && tab === item.id ? 'active' : ''}
            onClick={() => editorOpen && tab === item.id ? setEditorOpen(false) : openEditor(item.id)}
          >
            <Icon name={item.icon} size={18} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  )
}

function CharacterEditor({ items, onChange }: { items: Character[]; onChange: (items: Character[]) => void }) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [birthDate, setBirthDate] = useState('2000-01-01')
  const [color, setColor] = useState(COLORS[0])
  const [error, setError] = useState('')

  function reset() { setEditingId(null); setName(''); setBirthDate('2000-01-01'); setColor(COLORS[0]); setError('') }
  function edit(item: Character) { setEditingId(item.id); setName(item.name); setBirthDate(item.birthDate); setColor(item.color); setError('') }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim() || !isIsoDate(birthDate)) { setError('Проверьте имя и дату рождения'); return }
    const next = { id: editingId ?? freshId('character'), name: name.trim(), birthDate, color }
    onChange(editingId ? items.map((item) => item.id === editingId ? next : item) : [...items, next])
    reset()
  }

  function remove(item: Character) {
    if (window.confirm(`Удалить персонажа «${item.name}»?`)) {
      onChange(items.filter((entry) => entry.id !== item.id))
      if (editingId === item.id) reset()
    }
  }

  return <div className="form-stack">
    <div className="editor-intro">
      <div className="mini-orbit">✦</div>
      <p>Добавить нового персонажа</p>
    </div>

    <form className="form-stack" onSubmit={submit}>
      <label><span>Имя</span><input required value={name} onChange={(event) => setName(event.target.value)} placeholder="Имя героя" /></label>
      <label><span>Дата рождения</span><input required type="date" value={birthDate} onChange={(event) => setBirthDate(event.target.value)} /></label>
      <label><span>Цвет</span><input className="color-input" type="color" value={color} onChange={(event) => setColor(event.target.value)} /></label>
      {error && <p className="field-error">{error}</p>}
      <button className="button primary" type="submit"><Icon name="plus" size={17} />{editingId ? 'Сохранить изменения' : 'Добавить героя'}</button>
      {editingId && <button className="button secondary" type="button" onClick={reset}>Отмена</button>}
    </form>

    <div className="item-list">
      {items.map((item) => (
        <div className="list-item" key={item.id}>
          <span className="color-chip" style={{ background: item.color }} />
          <button className="list-main" onClick={() => edit(item)}>
            <strong>{item.name}</strong>
            <small>{formatDate(item.birthDate)}</small>
          </button>
          <button className="delete-button" aria-label={`Удалить ${item.name}`} onClick={() => remove(item)}><Icon name="trash" size={16} /></button>
        </div>
      ))}
    </div>
  </div>
}

function EventEditor({ items, selectedId, onSelect, onChange }: { items: TimelineEvent[]; selectedId: string | null; onSelect: (id: string | null) => void; onChange: (items: TimelineEvent[]) => void }) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [date, setDate] = useState('2024-01-01')
  const [isDuration, setIsDuration] = useState(false)
  const [endDate, setEndDate] = useState('2024-12-31')
  const [description, setDescription] = useState('')
  const [color, setColor] = useState(COLORS[0])
  const [error, setError] = useState('')

  useEffect(() => {
    const selected = items.find((item) => item.id === selectedId)
    if (selected) edit(selected)
    // Selecting an event on the timeline intentionally opens it in this editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId])

  function reset() { setEditingId(null); setName(''); setDate('2024-01-01'); setIsDuration(false); setEndDate('2024-12-31'); setDescription(''); setColor(COLORS[0]); setError(''); onSelect(null) }
  function edit(item: TimelineEvent) { setEditingId(item.id); setName(item.name); setDate(item.date); setIsDuration(Boolean(item.endDate)); setEndDate(item.endDate ?? item.date); setDescription(item.description); setColor(item.color); setError(''); onSelect(item.id) }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim() || !isIsoDate(date)) { setError('Проверьте название и дату события'); return }
    if (isDuration && (!isIsoDate(endDate) || endDate <= date)) { setError('Конец длительного события должен быть позже начала'); return }
    const next: TimelineEvent = { id: editingId ?? freshId('event'), name: name.trim(), date, endDate: isDuration ? endDate : undefined, description: description.trim(), color }
    onChange(editingId ? items.map((item) => item.id === editingId ? next : item) : [...items, next])
    reset()
  }

  function remove(item: TimelineEvent) {
    if (window.confirm(`Удалить событие «${item.name}»?`)) {
      onChange(items.filter((entry) => entry.id !== item.id))
      if (editingId === item.id) reset()
    }
  }

  return <div className="form-stack">
    <div className="editor-intro">
      <div className="mini-orbit">✧</div>
      <p>Добавить новые события</p>
    </div>

    <form className="form-stack" onSubmit={submit}>
      <label><span>Название</span><input required value={name} onChange={(event) => setName(event.target.value)} placeholder="Что произошло?" /></label>
      <label className="duration-toggle">
        <input type="checkbox" checked={isDuration} onChange={(event) => {
          const checked = event.target.checked
          setIsDuration(checked)
          if (checked && endDate <= date) setEndDate(date)
        }} />
        <span><strong>Протяжённое событие</strong><small>Например, дружба, путешествие или война</small></span>
      </label>
      <div className={isDuration ? 'date-pair' : ''}>
        <label><span>{isDuration ? 'Начало' : 'Дата'}</span><input required type="date" value={date} onChange={(event) => {
          setDate(event.target.value)
          if (isDuration && endDate < event.target.value) setEndDate(event.target.value)
        }} /></label>
        {isDuration && <label><span>Конец</span><input required type="date" min={date} value={endDate} onChange={(event) => setEndDate(event.target.value)} /></label>}
      </div>
      <label><span>Описание</span><textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Короткая заметка о событии" /></label>
      <label><span>Цвет</span><input className="color-input" type="color" value={color} onChange={(event) => setColor(event.target.value)} /></label>
      {error && <p className="field-error">{error}</p>}
      <button className="button primary" type="submit"><Icon name="plus" size={17} />{editingId ? 'Сохранить изменения' : 'Добавить событие'}</button>
      {editingId && <button className="button secondary" type="button" onClick={reset}>Отмена</button>}
    </form>

    <div className="item-list">
      {[...items].sort((a, b) => a.date.localeCompare(b.date)).map((item) => (
        <div className="list-item" key={item.id}>
          <span className="color-chip" style={{ background: item.color }} />
          <button className="list-main" onClick={() => edit(item)}>
            <strong>{item.name}</strong>
            <small>{item.endDate ? `${formatDate(item.date)} — ${formatDate(item.endDate)}` : formatDate(item.date)}</small>
          </button>
          <button className="delete-button" aria-label={`Удалить ${item.name}`} onClick={() => remove(item)}><Icon name="trash" size={16} /></button>
        </div>
      ))}
    </div>
  </div>
}

export default App
