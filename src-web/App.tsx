import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { ageAt, eventPosition, formatDate, isIsoDate, monthNames } from './dateUtils'
import { cloudConfigured, currentSession, downloadDocument, sendMagicLink, signOut, supabase, uploadDocument } from './cloud'
import { COLORS, initialDocument } from './initialData'
import { loadLocalDocument, saveLocalDocument } from './localDb'
import type { Character, TimelineDocument, TimelineEvent } from './types'

type Tab = 'characters' | 'events' | 'settings' | 'cloud'
type Notice = { kind: 'ok' | 'error'; text: string } | null

function freshId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`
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
    return { id: item.id || freshId('event'), name: item.name, date: item.date, description: item.description || '', color: item.color || COLORS[index % COLORS.length] }
  })

  return {
    version: 1,
    title: candidate.title || 'Таймлайн',
    startYear: Number.isInteger(candidate.startYear) ? Number(candidate.startYear) : 2024,
    yearRange: Number.isInteger(candidate.yearRange) ? Math.max(1, Number(candidate.yearRange)) : 30,
    updatedAt: new Date().toISOString(),
    characters,
    events
  }
}

function App() {
  const [document, setDocument] = useState<TimelineDocument>(initialDocument)
  const [hydrated, setHydrated] = useState(false)
  const [selectedYear, setSelectedYear] = useState(initialDocument.startYear)
  const [selectedMonth, setSelectedMonth] = useState(1)
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('characters')
  const [notice, setNotice] = useState<Notice>(null)
  const [email, setEmail] = useState('')
  const [userEmail, setUserEmail] = useState<string | null>(null)
  const importRef = useRef<HTMLInputElement>(null)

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
    currentSession().then((session) => setUserEmail(session?.user.email ?? null)).catch(() => undefined)
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setUserEmail(session?.user.email ?? null))
    return () => data.subscription.unsubscribe()
  }, [])

  const years = useMemo(
    () => Array.from({ length: document.yearRange }, (_, index) => document.startYear + index),
    [document.startYear, document.yearRange]
  )
  const visibleEvents = useMemo(
    () => document.events.filter((event) => Number(event.date.slice(0, 4)) === selectedYear).sort((a, b) => a.date.localeCompare(b.date)),
    [document.events, selectedYear]
  )
  const selectedEvent = document.events.find((event) => event.id === selectedEventId) ?? null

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
      const imported = normalizeDocument(JSON.parse(await file.text()))
      if (!window.confirm('Заменить текущую временную линию данными из файла?')) return
      setDocument(imported)
      setSelectedYear(imported.startYear)
      setSelectedEventId(null)
      notify('ok', 'Данные импортированы')
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Не удалось импортировать файл')
    }
  }

  async function handleMagicLink(event: FormEvent) {
    event.preventDefault()
    try {
      await sendMagicLink(email.trim())
      notify('ok', 'Ссылка для входа отправлена на почту')
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Не удалось отправить ссылку')
    }
  }

  async function handleUpload() {
    if (!window.confirm('Заменить облачную копию текущими данными с этого устройства?')) return
    try {
      await uploadDocument(document)
      notify('ok', 'Данные сохранены в Supabase')
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Ошибка отправки в облако')
    }
  }

  async function handleDownload() {
    if (!window.confirm('Загрузить облачную копию и заменить локальные данные?')) return
    try {
      const remote = await downloadDocument()
      if (!remote) {
        notify('error', 'В облаке пока нет сохранённой временной линии')
        return
      }
      const normalized = normalizeDocument(remote)
      setDocument(normalized)
      setSelectedYear(normalized.startYear)
      setSelectedEventId(null)
      notify('ok', 'Облачная копия загружена')
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Ошибка загрузки из облака')
    }
  }

  return (
    <div className="app-shell">
      <div className="portrait-hint">Поверните iPhone горизонтально — временная линия лучше работает в альбомном формате.</div>
      <header className="app-header">
        <div>
          <p className="eyebrow">Timeline of</p>
          <input
            className="title-input"
            aria-label="Название временной линии"
            value={document.title}
            onChange={(event) => updateDocument((current) => ({ ...current, title: event.target.value }))}
          />
        </div>
        <div className="header-actions">
          <button className="button ghost" onClick={() => importRef.current?.click()}>Импорт</button>
          <button className="button ghost" onClick={exportJson}>Экспорт</button>
          <input ref={importRef} className="visually-hidden" type="file" accept="application/json,.json" onChange={importJson} />
          <span className="save-state"><span className="status-dot" />Сохранено локально</span>
        </div>
      </header>

      {notice && <div className={`notice ${notice.kind}`} role="status">{notice.text}</div>}

      <main className="workspace">
        <section className="timeline-workspace">
          <div className="date-controls panel">
            <label>
              <span>Год</span>
              <select value={selectedYear} onChange={(event) => { setSelectedYear(Number(event.target.value)); setSelectedEventId(null) }}>
                {years.map((year) => <option key={year}>{year}</option>)}
              </select>
            </label>
            <div className="current-date">
              <strong>{monthNames[selectedMonth - 1]}</strong>
              <span>{selectedYear}</span>
            </div>
            <label className="month-control">
              <span>Месяц</span>
              <input type="range" min="1" max="12" value={selectedMonth} onChange={(event) => setSelectedMonth(Number(event.target.value))} />
            </label>
          </div>

          <section className="timeline panel" aria-label={`События за ${selectedYear} год`}>
            <div className="section-heading">
              <div>
                <p className="eyebrow">ХРОНОЛОГИЯ</p>
                <h2>{selectedYear}</h2>
              </div>
              <span>{visibleEvents.length} событий</span>
            </div>
            <div className="timeline-scroll">
              <div className="timeline-track">
                <div className="timeline-line" />
                {monthNames.map((month, index) => (
                  <button
                    className={`month-tick ${selectedMonth === index + 1 ? 'active' : ''}`}
                    style={{ left: `${(index / 11) * 100}%` }}
                    key={month}
                    onClick={() => setSelectedMonth(index + 1)}
                  >
                    <i />
                    <span>{month}</span>
                  </button>
                ))}
                {visibleEvents.map((event, index) => (
                  <button
                    key={event.id}
                    className={`event-marker ${selectedEventId === event.id ? 'selected' : ''}`}
                    style={{ left: `${eventPosition(event.date)}%`, top: `${18 + (index % 3) * 22}px`, '--event-color': event.color } as React.CSSProperties}
                    onClick={() => setSelectedEventId(selectedEventId === event.id ? null : event.id)}
                    aria-label={`${event.name}, ${formatDate(event.date)}`}
                  />
                ))}
              </div>
            </div>
            {selectedEvent ? (
              <div className="event-card">
                <span className="color-chip" style={{ background: selectedEvent.color }} />
                <div><strong>{selectedEvent.name}</strong><small>{formatDate(selectedEvent.date)}</small></div>
                <p>{selectedEvent.description || 'Описание не добавлено'}</p>
                <button className="text-button" onClick={() => setTab('events')}>Редактировать</button>
              </div>
            ) : <p className="timeline-tip">Нажмите на цветную точку, чтобы открыть событие.</p>}
          </section>

          <section className="ages-section">
            <div className="section-heading compact">
              <div><p className="eyebrow">ВОЗРАСТ НА ВЫБРАННУЮ ДАТУ</p><h2>{monthNames[selectedMonth - 1]} {selectedYear}</h2></div>
            </div>
            <div className="age-grid">
              {document.characters.map((character) => (
                <article className="age-card" key={character.id}>
                  <span className="character-color" style={{ background: character.color }} />
                  <div><h3>{character.name}</h3><p>Родился: {formatDate(character.birthDate)}</p></div>
                  <strong>{ageAt(character.birthDate, selectedYear, selectedMonth)}</strong>
                </article>
              ))}
              {document.characters.length === 0 && <p className="empty-state">Добавьте первого персонажа в редакторе справа.</p>}
            </div>
          </section>
        </section>

        <aside className="editor panel">
          <nav className="tabs" aria-label="Редактор">
            <button className={tab === 'characters' ? 'active' : ''} onClick={() => setTab('characters')}>Герои</button>
            <button className={tab === 'events' ? 'active' : ''} onClick={() => setTab('events')}>События</button>
            <button className={tab === 'settings' ? 'active' : ''} onClick={() => setTab('settings')}>Проект</button>
            <button className={tab === 'cloud' ? 'active' : ''} onClick={() => setTab('cloud')}>Облако</button>
          </nav>
          <div className="editor-content">
            {tab === 'characters' && <CharacterEditor items={document.characters} onChange={(characters) => updateDocument((current) => ({ ...current, characters }))} />}
            {tab === 'events' && <EventEditor items={document.events} selectedId={selectedEventId} onSelect={setSelectedEventId} onChange={(events) => updateDocument((current) => ({ ...current, events }))} />}
            {tab === 'settings' && (
              <div className="form-stack">
                <div><p className="eyebrow">ДИАПАЗОН</p><h2>Настройки проекта</h2></div>
                <label><span>Первый год</span><input type="number" min="1" max="9999" value={document.startYear} onChange={(event) => updateDocument((current) => ({ ...current, startYear: Number(event.target.value) }))} /></label>
                <label><span>Количество лет</span><input type="number" min="1" max="200" value={document.yearRange} onChange={(event) => updateDocument((current) => ({ ...current, yearRange: Math.max(1, Number(event.target.value)) }))} /></label>
                <p className="help-text">Все изменения автоматически сохраняются в IndexedDB этого браузера. Периодически делайте экспорт JSON.</p>
              </div>
            )}
            {tab === 'cloud' && (
              <div className="form-stack">
                <div><p className="eyebrow">SUPABASE</p><h2>Синхронизация</h2></div>
                {!cloudConfigured ? (
                  <div className="setup-box"><strong>Облако не подключено</strong><p>Создайте файл <code>.env.local</code> по инструкции из README и перезапустите приложение.</p></div>
                ) : userEmail ? (
                  <>
                    <div className="account-card"><span className="status-dot online" /><div><small>Выполнен вход</small><strong>{userEmail}</strong></div></div>
                    <button className="button primary" onClick={handleUpload}>Сохранить это устройство в облако</button>
                    <button className="button secondary" onClick={handleDownload}>Загрузить копию из облака</button>
                    <button className="text-button danger" onClick={() => signOut().catch((error: Error) => notify('error', error.message))}>Выйти</button>
                    <p className="help-text">Синхронизация запускается вручную, чтобы случайно не перезаписать более свежую версию.</p>
                  </>
                ) : (
                  <form className="form-stack" onSubmit={handleMagicLink}>
                    <p className="help-text">Введите email. Supabase отправит одноразовую ссылку для входа без пароля.</p>
                    <label><span>Email</span><input type="email" required placeholder="author@example.com" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
                    <button className="button primary" type="submit">Получить ссылку</button>
                  </form>
                )}
              </div>
            )}
          </div>
        </aside>
      </main>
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
    if (window.confirm(`Удалить персонажа «${item.name}»?`)) { onChange(items.filter((entry) => entry.id !== item.id)); if (editingId === item.id) reset() }
  }

  return <div className="form-stack">
    <div><p className="eyebrow">ПЕРСОНАЖИ</p><h2>{editingId ? 'Изменить героя' : 'Новый герой'}</h2></div>
    <form className="form-stack" onSubmit={submit}>
      <label><span>Имя</span><input required value={name} onChange={(event) => setName(event.target.value)} placeholder="Имя персонажа" /></label>
      <label><span>Дата рождения</span><input required type="date" value={birthDate} onChange={(event) => setBirthDate(event.target.value)} /></label>
      <label><span>Цвет</span><input className="color-input" type="color" value={color} onChange={(event) => setColor(event.target.value)} /></label>
      {error && <p className="field-error">{error}</p>}
      <button className="button primary" type="submit">{editingId ? 'Сохранить изменения' : 'Добавить персонажа'}</button>
      {editingId && <button className="button secondary" type="button" onClick={reset}>Отмена</button>}
    </form>
    <div className="item-list">
      {items.map((item) => <div className="list-item" key={item.id}><span className="color-chip" style={{ background: item.color }} /><button onClick={() => edit(item)}><strong>{item.name}</strong><small>{formatDate(item.birthDate)}</small></button><button className="delete-button" aria-label={`Удалить ${item.name}`} onClick={() => remove(item)}>×</button></div>)}
    </div>
  </div>
}

function EventEditor({ items, selectedId, onSelect, onChange }: { items: TimelineEvent[]; selectedId: string | null; onSelect: (id: string | null) => void; onChange: (items: TimelineEvent[]) => void }) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [date, setDate] = useState('2024-01-01')
  const [description, setDescription] = useState('')
  const [color, setColor] = useState(COLORS[0])
  const [error, setError] = useState('')

  useEffect(() => {
    const selected = items.find((item) => item.id === selectedId)
    if (selected) edit(selected)
  // Selecting an event on the timeline intentionally opens it in this editor.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId])

  function reset() { setEditingId(null); setName(''); setDate('2024-01-01'); setDescription(''); setColor(COLORS[0]); setError(''); onSelect(null) }
  function edit(item: TimelineEvent) { setEditingId(item.id); setName(item.name); setDate(item.date); setDescription(item.description); setColor(item.color); setError(''); onSelect(item.id) }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim() || !isIsoDate(date)) { setError('Проверьте название и дату события'); return }
    const next = { id: editingId ?? freshId('event'), name: name.trim(), date, description: description.trim(), color }
    onChange(editingId ? items.map((item) => item.id === editingId ? next : item) : [...items, next])
    reset()
  }
  function remove(item: TimelineEvent) {
    if (window.confirm(`Удалить событие «${item.name}»?`)) { onChange(items.filter((entry) => entry.id !== item.id)); if (editingId === item.id) reset() }
  }

  return <div className="form-stack">
    <div><p className="eyebrow">СОБЫТИЯ</p><h2>{editingId ? 'Изменить событие' : 'Новое событие'}</h2></div>
    <form className="form-stack" onSubmit={submit}>
      <label><span>Название</span><input required value={name} onChange={(event) => setName(event.target.value)} placeholder="Что произошло?" /></label>
      <label><span>Дата</span><input required type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
      <label><span>Описание</span><textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Заметка о событии" /></label>
      <label><span>Цвет</span><input className="color-input" type="color" value={color} onChange={(event) => setColor(event.target.value)} /></label>
      {error && <p className="field-error">{error}</p>}
      <button className="button primary" type="submit">{editingId ? 'Сохранить изменения' : 'Добавить событие'}</button>
      {editingId && <button className="button secondary" type="button" onClick={reset}>Отмена</button>}
    </form>
    <div className="item-list">
      {[...items].sort((a, b) => a.date.localeCompare(b.date)).map((item) => <div className="list-item" key={item.id}><span className="color-chip" style={{ background: item.color }} /><button onClick={() => edit(item)}><strong>{item.name}</strong><small>{formatDate(item.date)}</small></button><button className="delete-button" aria-label={`Удалить ${item.name}`} onClick={() => remove(item)}>×</button></div>)}
    </div>
  </div>
}

export default App
