const assert = require('node:assert/strict')
const { test, before, after } = require('node:test')
const { chromium } = require('playwright')
const fs = require('node:fs/promises')
const path = require('node:path')

const origin = process.env.FRONTEND_URL || 'http://localhost:5173'
let browser
before(async () => {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}),
  })
})
after(async () => {
  await browser?.close()
})

const { fixturePdf } = require('./fixtures.cjs')

async function workspace(role = 'student', failFirstEvent = false, reader = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  const errors = [],
    requests = [],
    batches = [],
    events = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  const run = {
    id: 'run-fixture',
    course_id: 'course-fixture',
    course_title: 'PDF regression fixture',
    code: 'RUN_PDF',
    status: 'active',
    data_origin: reader.demo ? 'synthetic' : 'real',
    course_run_start_date: '2026-10-06',
    timezone: 'Asia/Bangkok',
  }
  const secondRun = { ...run, id: 'run-other', code: 'RUN_OTHER' }
  let practiceGraded = false
  const material = {
    document_version_id: 'version-fixture',
    title: 'PDF regression fixture',
    document_code: 'PDF',
    version: 1,
    page_start: 2,
    page_end: 2,
    order_index: 1,
  }
  const topic = {
    id: 'topic-fixture',
    code: 'FL01',
    title: 'Layout',
    order_index: 1,
    objectives: ['Read PDF'],
    prerequisite_topic_ids: [],
    materials: [material],
    quiz: {
      published_version_id: 'quiz-fixture',
      question_count: reader.quizSize || 1,
      pass_percent: 70,
      min_questions: 1,
    },
  }
  const document = {
    id: 'document-fixture',
    code: 'PDF',
    title: 'PDF regression fixture',
    status: 'published',
    document_type: reader.kind || 'lecture', show_in_learning: true,
    versions: [{ id: 'version-fixture', version: 1, page_count: reader.count || 2, status: 'ready' }],
  }
  const item = {
    quiz_version_item_id: 'item-fixture',
    stem: 'Row direction?',
    options: { A: 'Horizontal', B: 'Vertical' },
    selected_option: null,
  }
  if (reader.multiVersions) {
    document.versions[0].version = 3
    document.versions.push({id:'version-older',version:2,page_count:2,status:'ready'}, {id:'version-oldest',version:1,page_count:2,status:'ready'})
  }
  let attempt = null,
    completed = false,
    eventFailed = false
  let forecastAttempts = 0
  let deleted = false
  const questions = [],
    quizzes = []
  const list = (items) => ({ items, total: items.length, limit: 100, offset: 0 })
  await context.route('**/api/**', async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      path = url.pathname.replace('/api/v1', ''),
      method = request.method()
    requests.push({ path, method })
    let payload
    if (path === '/auth/me')
      payload = {
        user: {
          id: 'user-fixture',
          role,
          email: 'fixture@example.com',
          display_name: 'PDF fixture',
        },
        csrf_token: 'fixture-csrf',
      }
    else if (path === '/me/resume' && method === 'PUT') {
      payload = {
        ...request.postDataJSON(),
        course_id: run.course_id,
        course_title: run.course_title,
        run_code: run.code,
        updated_at: '2026-10-26T10:00:00Z',
        notice: null,
      }
    } else if (path === '/auth/logout') {
      await route.fulfill({ status: 204 })
      return
    } else if (path === '/course-runs') payload = list(reader.switchPracticeRun ? [run, secondRun] : [run])
    else if (path === '/catalog/categories') payload = []
    else if (path === '/catalog/courses') payload = list([])
    else if (path === '/courses')
      payload = list([{ id: run.course_id, code: 'PDF_FIXTURE', title: run.course_title }])
    else if (path.endsWith('/topics')) payload = list(reader.journeyTopics ? [topic, { ...topic, id: 'topic-second', code: 'FL02', title: 'Chủ đề thứ hai', order_index: 2 }] : [topic])
    else if (path === '/documents/document-fixture' && method === 'PATCH') {
      const patch = request.postDataJSON()
      if (patch.code === 'DUPLICATE') {
        await route.fulfill({
          status: 409,
          json: { error: { code: 'DOCUMENT_CODE_EXISTS', message: 'Mã tài liệu đã tồn tại.' } },
        })
        return
      }
      Object.assign(document, patch)
      payload = document
    } else if (path === '/documents/document-fixture' && method === 'DELETE') {
      deleted = true
      await route.fulfill({ status: 204 })
      return
    } else if (path === '/documents/document-fixture/file' && method === 'PUT') {
      const multipart = request.postDataBuffer().toString('latin1')
      if (!multipart.includes('%PDF-')) {
        await route.fulfill({
          status: 415,
          json: { error: { code: 'PDF_REQUIRED', message: 'Tệp tải lên phải là PDF.' } },
        })
        return
      }
      document.status = 'draft'
      document.versions = [
        {
          id: 'version-replacement',
          version: 2,
          page_count: 2,
          status: 'ready',
          original_filename: 'replacement.pdf',
        },
      ]
      payload = document
    } else if (path.endsWith('/question-import') && method === 'POST') {
      const multipart = request.postDataBuffer().toString('utf8')
      const items = JSON.parse(multipart.split('\r\n\r\n')[1].split('\r\n--')[0]).questions
      const confirm = multipart.includes('name="confirm"\r\n\r\ntrue')
      const seen = new Set()
      const saved_by_topic = {}
      const rows = items.map((item, index) => {
        const row = { line: index + 1, topic: item.topic_id, stem: item.stem, answer: item.correct_option }
        const existing = questions.find(question => question.code === item.id)
        if (!item.correct_option) return { ...row, status: 'error', issue: 'Thiếu đáp án.' }
        if (seen.has(item.id)) return { ...row, status: 'duplicate' }
        seen.add(item.id)
        if (existing) return { ...row, status: 'existing', version_id: existing.id }
        if (!confirm) return { ...row, status: 'ready' }
        const version_id = `qv-${item.id}`
        questions.push({ ...item, id: version_id, code: item.id, question_id: `q-${item.id}`, version: 1,
          sources: [{ document_version_id: 'version-fixture', pdf_page: 1 }] })
        saved_by_topic[item.topic_id] = (saved_by_topic[item.topic_id] || 0) + 1
        return { ...row, status: 'saved', version_id }
      })
      payload = { rows, saved_by_topic }
    } else if (path.endsWith('/questions') && method === 'POST') {
      const body = request.postDataJSON()
      payload = { ...body, id: `qv-${body.code}`, question_id: `q-${body.code}`, version: 1 }
      questions.push(payload)
    } else if (path.endsWith('/question-versions')) payload = list(questions)
    else if (path.endsWith('/quiz-versions') && method === 'POST') {
      const ids = request.postDataJSON().question_version_ids
      payload = {
        id: `quiz-${quizzes.length + 1}`,
        version: quizzes.length + 1,
        status: 'draft',
        question_count: ids.length,
        items: questions.filter((q) => ids.includes(q.id)),
      }
      quizzes.push(payload)
    } else if (path.endsWith('/quiz-versions')) payload = list(quizzes)
    else if (path.endsWith('/answer-visibility') && method==='PUT') {
      const quiz=quizzes.find(q=>path.includes('/'+q.id+'/'))
      quiz.show_answers=request.postDataJSON().show_answers
      payload=quiz
    }
    else if (path.startsWith('/quiz-versions/')) payload = quizzes.find((q) => path.endsWith(q.id))
    else if (path.endsWith('/documents')) payload = list(deleted ? [] : [document])
    else if (path.endsWith('/results'))
      payload = list(reader.savedResults ?? (attempt?.status === 'completed' ? [attempt] : []))
    else if (path.endsWith('/report'))
      payload = list([
        {
          enrollment_id: 'enrollment-fixture',
          display_name: 'Report student',
          student_email: 'report@example.com',
          enrollment_status: 'active',
          page_views: requests.filter((r) => r.path.endsWith('/report')).length,
          attempt_count: 0,
          learning_path: { revision: 1, steps: [], topic_states: [] },
          latest_results: [],
        },
      ])
    else if (path.endsWith('/events') && method === 'POST') {
      const batch = request.postDataJSON().events
      batches.push(batch)
      if (failFirstEvent && !eventFailed) {
        eventFailed = true
        await route.fulfill({
          status: 503,
          json: { error: { code: 'FIXTURE_UNAVAILABLE', message: 'Retry fixture' } },
        })
        return
      }
      for (const event of batch)
        if (!events.some((old) => old.client_event_id === event.client_event_id))
          events.push({
            ...event,
            id: event.client_event_id,
            occurred_at: '2026-10-06T10:00:00Z',
            data_origin: 'real',
          })
      payload = { accepted: batch.length }
    } else if (path.endsWith('/events'))
      payload = { ...list(events.slice(-10)), total: events.length }
    else if (path.endsWith('/learning-path')) {
      const state = {
        topic_id: topic.id,
        topic_code: topic.code,
        title: topic.title,
        state: completed ? 'mastered' : 'not_assessed',
        score_percent: completed ? 100 : null,
        reason: 'no_current_assessment',
        quiz_version_id: 'quiz-fixture',
      }
      payload = {
        revision: completed ? 2 : 1,
        generated_at: '2026-10-06T10:00:00Z',
        data_origin: 'real',
        topic_states: [state],
        unavailable_topics: [],
        warnings: [],
        steps: completed ? [] : [{ ...state, position: 1, materials: [material] }],
      }
      if(reader.skills) {
        const refreshed = practiceGraded && path.includes('/run-fixture/')
        if (refreshed && reader.practiceRefresh) await reader.practiceRefresh
        if (refreshed && reader.practiceRefreshError) {
          await route.fulfill({ status: 503, json: { error: { code: 'FIXTURE', message: 'Lỗi tải lại lộ trình fixture' } } })
          return
        }
        const mastered = refreshed && reader.practiceMastered
        const skill={skill_id:'skill-fixture',topic_id:topic.id,code:'SK1',title:'Kỹ năng kiểm thử',state:mastered ? 'mastered' : 'insufficient_evidence',evidence_count:0,correct_count:0,min_questions:3,mapped_question_count:3,practice_available:reader.practiceAvailable}
        const step={...skill,topic_code:topic.code,reason:'skill_insufficient',prerequisite_skill_ids:[],materials:[material],quiz_version_id:'quiz-fixture'}
        payload.skill_states=[skill];payload.skill_steps=mastered ? [] : [step]
        payload.tiers=[{code:'PREREQUISITES',skills:mastered ? [] : [step]},{code:'WEAK_SKILLS',skills:[]},{code:'ADVANCED',skills:[]}]
      }
    } else if(path.endsWith('/practice')) {
      payload={id:'practice-fixture',graded_at:null,items:[1,2,3].map(i=>({id:String(i),stem:`Câu luyện ${i}`,options:{A:'Một',B:'Hai',C:'Ba',D:'Bốn'}}))}
    } else if(path.endsWith('/skill-practices/practice-fixture/submit')) {
      if (reader.practiceSubmitError) {
        reader.practiceSubmitError = false
        await route.fulfill({ status: 503, json: { error: { code: 'FIXTURE', message: 'Lỗi nộp bài fixture' } } })
        return
      }
      practiceGraded = true
      const correct = reader.practiceCorrect ?? 3
      payload={id:'practice-fixture',graded_at:'2026-11-10T00:00:00Z',correct_count:correct,items:[1,2,3].map(i=>({id:String(i),stem:`Câu luyện ${i}`,options:{A:'Một',B:'Hai',C:'Ba',D:'Bốn'},correct:i<=correct,explanation:'Nguồn kiểm thử'}))}
    } else if (path.endsWith('/learning-activity'))
      payload = {
        active_days: events.length ? 1 : 0, page_views: events.filter(event => event.type === 'page_view').length,
        active_days_7: events.length ? 1 : 0, page_views_7: events.filter(event => event.type === 'page_view').length,
        documents_7: events.length ? 1 : 0, last_activity_at: null, last_read: null, schedule: reader.schedule ?? [],
        started: !reader.futureRun, starts_at: '2026-10-05T17:00:00Z', timezone: 'Asia/Bangkok',
        completed_days: reader.forecast ? 43 : reader.futureRun ? 0 : 10,
        window_days: 43, cutoff_end_at: '2026-11-17T17:00:00Z',
        linked_run: reader.switchPracticeRun && path.includes('/run-fixture/') ? secondRun : null,
      }
    else if (path.endsWith('/prediction-history'))
      payload = {items: reader.forecastHistory || []}
    else if ((path.endsWith('/engagement-forecast') || path.endsWith('/prediction')) && method === 'GET')
      payload = reader.forecastByRun?.[path.split('/')[2]] || reader.savedForecast || {
        status: reader.forecast ? 'not_computed' : 'not_ready',
        risk_score: null,
        cutoff_end_at: '2026-11-17T17:00:00Z',
        data_origin: 'real',
      }
    else if ((path.endsWith('/engagement-forecast') || path.endsWith('/predictions')) && method === 'POST') {
      reader.onForecastPost?.(path)
      if (reader.forecastPostDelay) await reader.forecastPostDelay
      payload = reader.updatedForecast || { status: ++forecastAttempts === 1 ? 'model_unavailable' : 'outside_range',
        risk_score: null, cutoff_end_at: '2026-11-17T17:00:00Z', data_origin: 'real' }
    }
    else if (path.endsWith('/chat-sessions'))
      payload = list([...(reader.emptyLatest ? [{id:'chat-empty',created_at:'2026-10-07T10:00:00Z'}] : []), { id: 'chat-fixture', created_at: '2026-10-06T10:00:00Z' }])
    else if (path.endsWith('/messages')) {
      const turns = reader.chatTurns || [
        {
          id: 'turn-fixture',
          question: 'Column?',
          answer: 'Column arranges children vertically.',
          status: 'answered',
          created_at: '2026-10-06T10:00:00Z',
          citations: [
            {
              ...material,
              chunk_id: 'chunk-fixture',
              pdf_page: 2,
              excerpt: 'Column arranges children vertically.',
            },
          ],
        },
      ]
      if (method === 'POST') {
        const data = request.postDataJSON()
        ;(reader.chatPosts ||= []).push(data)
        if (reader.chatGate) await reader.chatGate
        if (reader.chatFailOnce) {
          reader.chatFailOnce = false
          await route.fulfill({status:503,json:{error:{code:'CHAT_UNAVAILABLE',message:'Provider fixture chưa sẵn sàng.'}}})
          return
        }
        payload = {...turns[0],id:`turn-${turns.length}`,request_key:data.request_key,question:data.message,
          topic_id:data.topic_id,document_version_id:data.document_version_id,pdf_page:data.pdf_page}
        reader.chatTurns = [...turns,payload]
      } else payload = list(path.includes('/chat-empty/') ? [] : turns)
    }
    else if (path.endsWith('/content')) {
      if (reader.denied) await route.fulfill({status:404,json:{error:{code:'NOT_FOUND',message:'PDF không còn quyền đọc.'}}})
      else await route.fulfill({ contentType: 'application/pdf', body: reader.pdf || fixturePdf() })
      return
    } else if (path === '/attempts/attempt-fixture' && method === 'GET') {
      payload = reader.reveal && completed ? {...attempt,items:attempt.items.map(x=>({...x,correct_option:'B',is_correct:false}))} : attempt
    } else if (path.endsWith('/attempts') && method === 'POST') {
      attempt = {
        id: 'attempt-fixture',
        topic_id: topic.id,
        quiz_version_id: 'quiz-fixture',
        status: 'in_progress',
        answer_revision: 1,
        started_at: '2026-10-06T10:00:00Z',
        items: reader.quizSize ? Array.from({length: reader.quizSize}, (_, i) => ({
          ...item, quiz_version_item_id: 'item-' + i,
        })) : [item],
      }
      payload = attempt
    } else if (path.endsWith('/answers')) {
      if (reader.failSave) { reader.failSave=false; await route.fulfill({status:503,json:{error:{code:'SAVE_FIXTURE',message:'Lưu tạm thời thất bại.'}}});return }
      attempt = {
        ...attempt,
        answer_revision: 2,
        items: [{ ...item, selected_option: request.postDataJSON().answers[0]?.selected_option }],
      }
      payload = attempt
    } else if (path.endsWith('/submit')) {
      completed = true
      attempt = {
        ...attempt,
        status: 'completed',
        score_percent: 100,
        correct_count: 1,
        total_questions: 1,
        passed_for_attempt_version: true,
        counts_for_current_mastery: true,
      }
      payload = attempt
    } else if (path === '/courses/course-fixture/skills' && method === 'GET')
      payload = {items: []}
    else if (path.endsWith('/rag')) {
      if (reader.ragFailOnce) {
        reader.ragFailOnce=false
        await route.fulfill({status:503,json:{error:{code:'RAG_TEMPORARY',message:'Trạng thái nguồn tạm thời chưa sẵn sàng.'}}})
        return
      }
      if (reader.ragDelay) await new Promise(resolve=>setTimeout(resolve,reader.ragDelay))
      payload = {
        enabled: reader.ragStatus === 'processing',
        legacy: false,
        status: reader.ragStatus || 'unprepared',
        document_status: 'published',
        usable_pages: 0,
        total_pages: 2,
        counts: { automatic: 0, checked: 0, needs_review: 0, excluded: 0 },
      }
    }
    else {
      errors.push(`Unexpected API: ${method} ${path}`)
      await route.fulfill({
        status: 404,
        json: { error: { code: 'FIXTURE_NOT_FOUND', message: 'Unexpected fixture request' } },
      })
      return
    }
    await route.fulfill({ json: payload })
  })
  if (reader.onPage) await reader.onPage(page)
  await page.goto(origin + '/workspace?view=home', { waitUntil: 'networkidle' })
  await page
    .getByRole('button', {
      name: role === 'teacher' ? 'Quản lý học phần' : 'Vào học phần',
      exact: true,
    })
    .click()
  if (role === 'teacher') {
    await page.getByRole('button', { name: 'Tài liệu', exact: true }).click()
    if (!reader.listOnly) await page.getByRole('button', { name: 'Mở tài liệu', exact: true }).click()
  } else {
    assert.equal(
      await page
        .locator('.workspace-card.topic-card').first()
        .evaluate((el) => getComputedStyle(el).display),
      'block',
      'Topic contents are stacked, not squeezed into one row',
    )
    assert.ok(
      await page
        .getByRole('button', { name: 'Vào học', exact: true }).first()
        .evaluate((el) => el.getBoundingClientRect().height < 70),
      'Topic action remains readable',
    )
    await page.getByRole('button', { name: 'Tiến độ học tập', exact: true }).click()
    await page.locator('.learning-insights').waitFor()
    if (reader.savedForecast) return { context, page, errors, requests }
    if (!reader.forecast) {
      await page.getByText('Chưa hoàn tất ngày học đầu tiên.', { exact: false }).waitFor()
      if (reader.futureRun) await page.getByText('Lớp chưa bắt đầu. Ngày bắt đầu', { exact: false }).waitFor()
      else await page.getByText('Chưa ghi nhận', { exact: true }).waitFor()
      await page.getByRole('heading', { name: 'Tiến độ & hoạt động học tập' }).waitFor()
      assert.equal(await page.locator('.risk-score').count(), 0)
      await page.getByRole('button', { name: 'Cập nhật đánh giá', exact: true }).waitFor()
    }
    await page.waitForLoadState('networkidle')
    await page.getByRole('button', { name: 'Nội dung học phần', exact: true }).click()
    await page.getByRole('button', { name: 'Chatbox AI', exact: true }).click()
    await page.locator('.chat-panel').waitFor()
    await page.getByRole('button', { name: 'Đóng trợ giảng', exact: true }).click()
    await page.getByRole('button', { name: 'Vào học', exact: true }).click()
  }
  await page.waitForLoadState('networkidle')
  return { context, page, errors, requests, batches, events, questions, quizzes }
}

async function waitForEventTotal(f, expected) {
  const deadline=Date.now()+5000
  while(f.events.length<expected && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,50))
  assert.equal(f.events.length,expected,'Exactly the visible page events are delivered')
}

test('topic study teacher retains document mapping and quiz editing actions', { timeout: 60000 }, async () => {
  const f = await workspace('teacher', false, { listOnly: true })
  try {
    const p = f.page
    await p.getByRole('button', { name: 'Chủ đề', exact: true }).click()
    await p.getByRole('button', { name: 'Quản lý chủ đề', exact: true }).click()
    for (const name of ['Xem trước PDF', 'Bỏ liên kết', 'Upload tài liệu mới', 'Biên soạn quiz', 'Chỉnh chủ đề']) {
      assert.ok(await p.getByRole('button', { name, exact: true }).isVisible())
    }
    await p.getByText('Gắn tài liệu đã công bố', { exact: true }).click()
    await p.locator('.topic-study-materials details select').waitFor({ state: 'visible' })
    assert.deepEqual(f.errors, [])
  } finally {
    await f.context.close()
  }
})

test('topic study layout keeps documents and quiz readable on desktop and mobile', { timeout: 60000 }, async () => {
  const f = await workspace()
  try {
    const p = f.page
    await p.locator('.topic-study-layout').waitFor()
    const output = path.resolve('../.local/topic-detail-ui')
    await fs.mkdir(output, { recursive: true })
    for (const width of [1440, 390]) {
      await p.setViewportSize({ width, height: 1000 })
      const materials = await p.locator('.topic-study-materials').boundingBox()
      const goals = await p.locator('.topic-study-objectives').boundingBox()
      assert.ok(width > 1000 ? goals.x > materials.x + materials.width : goals.y > materials.y + materials.height)
      assert.ok(await p.getByRole('heading', { name: 'Quiz chủ đề', exact: true }).isVisible())
      const read = p.getByRole('button', { name: 'Đọc tài liệu', exact: true })
      assert.ok((await read.boundingBox()).height >= 44)
      await read.focus()
      assert.equal(await read.evaluate(el => el === document.activeElement), true)
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await p.screenshot({ path: path.join(output, `topic-${width}.png`), fullPage: true })
    }
    await openPdf(p, p.getByRole('button', { name: 'Đọc tài liệu', exact: true }), 2)
    await p.getByRole('button', { name: 'Về chủ đề', exact: true }).click()
    await p.getByRole('button', { name: 'Làm quiz', exact: true }).click()
    await p.getByRole('button', { name: 'Bắt đầu làm', exact: true }).waitFor()
    assert.deepEqual(f.errors, [])
  } finally {
    await f.context.close()
  }
})

function countRequests(fixture, suffix) {
  return fixture.requests.filter(
    (request) => request.method === 'GET' && request.path.endsWith(suffix),
  ).length
}

test('prediction keeps not-ready real and demo classes disabled without sending a compute request', async () => {
  for (const demo of [false, true]) {
    const f = await workspace('student', false, {
      demo, forecast: true,
      savedForecast: { status: 'not_ready', risk_score: null, data_origin: demo ? 'synthetic' : 'real' },
    })
    try {
      await f.page.getByRole('button', { name: 'Tiến độ học tập', exact: true }).click()
      const panel = f.page.locator('.risk-panel')
      await panel.getByText(demo ? 'Đang thu thập dữ liệu' : 'Chưa hoàn tất ngày học đầu tiên.', { exact: false }).waitFor()
      assert.equal(await panel.getByRole('button', { name: 'Cập nhật đánh giá', exact: true }).isDisabled(), true)
      assert.equal(await panel.locator('.forecast-score').count(), 0)
      assert.equal(f.requests.filter(r => r.method === 'POST' && /\/(engagement-forecast|predictions)$/.test(r.path)).length, 0)
      assert.deepEqual(f.errors, [])
    } finally { await f.context.close() }
  }
})

test('prediction shows missing activity without a misleading score', async () => {
  const f = await workspace('student', false, { savedForecast: { status: 'insufficient_data', risk_score: null } })
  try {
    const panel = f.page.locator('.risk-panel')
    await panel.getByText('Chưa thể đánh giá nguy cơ', { exact: false }).waitFor()
    assert.equal(await panel.locator('.forecast-score').count(), 0)
    await panel.getByRole('button', { name: 'Mở tài liệu học tập' }).waitFor()
  } finally { await f.context.close() }
})

test('prediction separates uncomputed, unavailable model and unsupported day without a score', async () => {
  const fixture = await workspace('student', false, { forecast: true })
  const { page } = fixture
  try {
    await page.getByRole('button', { name: 'Tiến độ học tập', exact: true }).click()
    await page.getByText('Chưa có dự báo mới.', { exact: false }).waitFor()
    assert.equal(fixture.requests.filter(r => r.path.endsWith('/engagement-forecast') && r.method === 'POST').length, 0)
    const compute = page.getByRole('button', { name: 'Cập nhật đánh giá', exact: true })
    await compute.click()
    await page.getByText('Chưa thể tính dự báo lúc này.', { exact: false }).waitFor()
    assert.equal(await page.locator('.risk-score').count(), 0)
    await compute.click()
    await page.getByText('Không hỗ trợ giai đoạn này.', { exact: true }).waitFor()
    assert.equal(await page.locator('.risk-score').count(), 0)
  } finally {
    await fixture.context.close()
  }
})

test('prediction history compares only the same model and preserves current assessment outside supported days', async () => {
  const fixture = await workspace('student', false, {
    savedForecast: {status:'outside_range',risk_score:null,cutoff_end_at:null,data_origin:'real'},
    forecastHistory: [
      {status:'ok',risk_score:.2,model_code:'daily-model',cutoff_end_at:'2026-11-10T17:00:00Z'},
      {status:'ok',risk_score:.9,model_code:'old-model',cutoff_end_at:'2026-11-09T17:00:00Z'},
    ],
  })
  try {
    const outside = fixture.page.getByText('Không hỗ trợ giai đoạn này.', {exact:true})
    await outside.waitFor()
    await fixture.page.getByText('Lịch sử dự báo', {exact:true}).click()
    await fixture.page.getByText('Điểm cảnh báo 20/100', {exact:false}).waitFor()
    assert.ok(await outside.isVisible(), 'Opening history keeps the current assessment visible')
    assert.equal(await fixture.page.getByText('Điểm cảnh báo 90/100', {exact:false}).count(), 0)
  } finally { await fixture.context.close() }
})

test('prediction shows the start date and no score before the class begins', async () => {
  const fixture = await workspace('student', false, { futureRun: true })
  await fixture.context.close()
})

test('prediction v2 explains changes in days and first quiz scores', async () => {
  const f = await workspace('student', false, { savedForecast: {
    status: 'ok', risk_score: 0.3, threshold_exceeded: true, feature_schema_version: 'engagement_daily_v2',
    cutoff_end_at: '2026-11-17T17:00:00Z', explanation: { contributions: [
      {feature:'activity_trend_7', value:-2/7, contribution:0.08},
      {feature:'assessment_score_trend', value:0.15, contribution:-0.05},
    ] },
  } })
  try {
    const panel = f.page.locator('.risk-panel')
    await panel.getByText('Theo hoạt động đọc và điểm quiz').waitFor()
    await panel.getByText('Vì sao có dự báo này?', {exact:true}).waitFor()
    assert.match(await panel.innerText(), /ít hơn tuần trước 2 ngày/)
    assert.match(await panel.innerText(), /cao hơn trung bình các bài trước 15 điểm/)
  } finally { await f.context.close() }
})

test('prediction presents the saved score and reasons in plain Vietnamese for real and demo classes', async () => {
  const savedForecast = {
    status: 'ok', risk_score: 0.555808, threshold_exceeded: true, model_code: 'internal_fixture',
    cutoff_end_at: '2026-11-17T17:00:00Z', explanation: {
      base_value: 0.34,
      contributions: [
        { feature: 'active_days', value: 0, contribution: 0.14 },
        { feature: 'days_since_last_activity', value: 43, contribution: 0.05 },
        { feature: 'mean_assessment_score', value: null, contribution: -0.01 },
        { feature: 'unknown_feature', value: 1, contribution: 0.02 },
      ],
    },
  }
  const real = await workspace('student', false, {
    savedForecast, updatedForecast: { ...savedForecast, risk_score: 0.15, threshold_exceeded: false },
  })
  try {
    const panel = real.page.locator('.risk-panel')
    await panel.getByText('Bạn có nguy cơ cao không đạt học phần', { exact: false }).waitFor()
    await panel.locator('.forecast-score strong').getByText('55,6',{exact:true}).waitFor()
    assert.equal(await panel.locator('.forecast-score small').innerText(),'/ 100')
    await panel.getByText('Vì sao có dự báo này?', { exact: true }).waitFor()
    await panel.getByText('Chưa có lượt xem tài liệu kể từ đầu lớp.', { exact: true }).waitFor()
    await panel.getByText('Chưa có điểm quiz để tham khảo.', { exact: true }).waitFor()
    assert.doesNotMatch(await panel.innerText(), /SHAP|internal_fixture|unknown_feature|cách ngày cuối/)
    await real.page.getByRole('button', { name: 'Cập nhật đánh giá', exact: true }).click()
    await panel.getByText('Nguy cơ không đạt học phần hiện ở mức thấp', { exact: false }).waitFor()
    await panel.locator('.forecast-score strong').getByText('15',{exact:true}).waitFor()
  } finally {
    await real.context.close()
  }
  const demo = await workspace('student', false, { demo: true, savedForecast: {
    ...savedForecast, explanation: { base_value: 0.34, contributions: [
      { feature: 'active_days', value: 3, contribution: 0.14 },
      { feature: 'days_since_last_activity', value: 0, contribution: -0.05 },
    ] },
  } })
  try {
    const panel = demo.page.locator('.risk-panel')
    await panel.getByText('Dữ liệu mô phỏng', { exact: true }).waitFor()
    await panel.getByText('Vì sao có dự báo này?', { exact: true }).waitFor()
    await panel.locator('.lowers .outlook-impact').getByText('↓ Giảm 5 điểm').waitFor()
    await panel.getByText('Có xem tài liệu vào ngày cuối được tính.', { exact: true }).waitFor()
  } finally {
    await demo.context.close()
  }
})

test('prediction uses one action for both methods and guards duplicate submissions', { timeout: 60000 }, async () => {
  for (const demo of [false, true]) {
    let release, started
    const delay = new Promise(resolve => { release = resolve })
    const post = new Promise(resolve => { started = resolve })
    const saved = { status: 'ok', risk_score: .4, data_origin: demo ? 'synthetic' : 'real', cutoff_end_at: '2026-11-17T17:00:00Z' }
    const f = await workspace('student', false, { demo, savedForecast: saved,
      updatedForecast: { ...saved, risk_score: .2 }, forecastPostDelay: delay, onForecastPost: started })
    try {
      const panel = f.page.locator('.risk-panel')
      await panel.getByText(demo ? 'Minh họa theo mốc 42 ngày' : 'Theo hoạt động đọc hằng ngày', { exact: true }).waitFor()
      const button = panel.getByRole('button', { name: 'Cập nhật đánh giá', exact: true })
      await button.evaluate(element => { element.click(); element.click() })
      await post
      const suffix = demo ? '/predictions' : '/engagement-forecast'
      assert.equal(f.requests.filter(r => r.method === 'POST' && r.path.endsWith(suffix)).length, 1)
      const response = f.page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(suffix))
      release(); await response
      await panel.locator('.forecast-score strong').getByText('20', { exact: true }).waitFor()
      await fs.mkdir(path.resolve('../.local/round2/ui'), { recursive: true })
      await panel.screenshot({ path: path.resolve(`../.local/round2/ui/forecast-${demo ? 'fixed' : 'daily'}-desktop.png`) })
      assert.deepEqual(f.errors, [])
    } finally { release(); await f.context.close() }
  }
})

test('prediction discards a delayed response from the previous class and isolates history', { timeout: 60000 }, async () => {
  let release, started
  const delay = new Promise(resolve => { release = resolve })
  const post = new Promise(resolve => { started = resolve })
  const saved = { status: 'ok', risk_score: .4, data_origin: 'real', cutoff_end_at: '2026-11-17T17:00:00Z' }
  const f = await workspace('student', false, { switchPracticeRun: true, savedForecast: saved,
    forecastByRun: { 'run-other': { ...saved, risk_score: .2 } },
    updatedForecast: { ...saved, risk_score: .99 }, forecastPostDelay: delay, onForecastPost: started })
  try {
    const p = f.page, panel = p.locator('.risk-panel')
    await panel.getByRole('button', { name: 'Cập nhật đánh giá', exact: true }).click(); await post
    await p.getByRole('combobox', { name: 'Lớp học', exact: true }).selectOption('run-other')
    await panel.locator('.forecast-score strong').getByText('20', { exact: true }).waitFor()
    const response = p.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/run-fixture/engagement-forecast'))
    release(); await response
    assert.equal(await panel.locator('.forecast-score strong').innerText(), '20')
    assert.equal(await panel.getByText('99', { exact: true }).count(), 0)
    assert.deepEqual(f.errors, [])
  } finally { release(); await f.context.close() }
})

test('prediction has no score or compute outside its window and stays usable on mobile', async () => {
  const f = await workspace('student', false, { savedForecast: {
    status: 'outside_range', risk_score: null, cutoff_end_at: null, data_origin: 'real',
  } })
  try {
    await f.page.setViewportSize({ width: 390, height: 844 })
    const panel = f.page.locator('.risk-panel')
    await panel.getByText('Không hỗ trợ giai đoạn này.', { exact: true }).waitFor()
    assert.equal(await panel.locator('.forecast-score').count(), 0)
    assert.equal(await panel.getByRole('button', { name: 'Cập nhật đánh giá', exact: true }).isDisabled(), true)
    assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
    await fs.mkdir(path.resolve('../.local/round2/ui'), { recursive: true })
    await panel.screenshot({ path: path.resolve('../.local/round2/ui/forecast-outside-window-mobile.png') })
    assert.deepEqual(f.errors, [])
  } finally { await f.context.close() }
})

test(
  'teacher edits metadata, replaces a PDF after validation and permanently deletes with cancellation',
  { timeout: 60000 },
  async () => {
    const f = await workspace('teacher'),
      p = f.page
    try {
      await p.getByRole('button', { name: 'Chỉnh sửa thông tin', exact: true }).click()
      assert.equal(await p.getByLabel('Hiển thị trong thư viện học phần', { exact: true })
        .evaluate(input => input.getBoundingClientRect().width), 20)
      await p.getByLabel('Mã tài liệu', { exact: true }).fill('DUPLICATE')
      await p.getByLabel('Tên tài liệu', { exact: true }).fill('Updated PDF title')
      await p.getByRole('button', { name: 'Lưu thông tin', exact: true }).click()
      await p.getByText('Mã tài liệu đã tồn tại.', { exact: true }).waitFor()
      assert.equal(
        await p.getByLabel('Tên tài liệu', { exact: true }).inputValue(),
        'Updated PDF title',
      )
      await p.getByLabel('Mã tài liệu', { exact: true }).fill('UPDATED')
      await p.getByRole('button', { name: 'Lưu thông tin', exact: true }).click()
      await p.getByRole('heading', { name: 'Updated PDF title', exact: true }).waitFor()
      await p.getByRole('button', { name: 'Chỉnh sửa thông tin', exact: true }).click()
      await p.getByLabel('Thay file PDF — xóa file cũ', { exact: true }).check()
      await p.getByLabel('PDF thay thế', { exact: true }).setInputFiles({
        name: 'bad.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('invalid PDF'),
      })
      await p.getByRole('button', { name: 'Lưu thông tin', exact: true }).click()
      await p.getByText('Tệp tải lên phải là PDF.', { exact: true }).waitFor()
      assert.equal(
        await p.getByLabel('Tên tài liệu', { exact: true }).inputValue(),
        'Updated PDF title',
      )
      await p.getByLabel('PDF thay thế', { exact: true }).setInputFiles({
        name: 'replacement.pdf',
        mimeType: 'application/pdf',
        buffer: fixturePdf(),
      })
      await p.getByRole('button', { name: 'Lưu thông tin', exact: true }).click()
      await p
        .getByText(
          'Đã thay PDF và xóa file cũ. Kiểm tra, gắn vào chủ đề và công bố lại tài liệu.',
          { exact: true },
        )
        .waitFor()
      assert.equal(
        await p.getByRole('button', { name: 'Thùng rác tài liệu', exact: true }).count(),
        0,
      )
      await screenshot(p, 'document-replaced-desktop.png')
      await p.setViewportSize({ width: 390, height: 844 })
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await screenshot(p, 'document-replaced-mobile.png')
      p.once('dialog', (d) => d.dismiss())
      await p.getByRole('button', { name: 'Xóa tài liệu', exact: true }).click()
      assert.equal(f.requests.filter((r) => r.method === 'DELETE').length, 0)
      p.once('dialog', (d) => {
        assert.match(d.message(), /Xóa vĩnh viễn/)
        return d.accept()
      })
      await p.getByRole('button', { name: 'Xóa tài liệu', exact: true }).click()
      await p.getByText('Đã xóa vĩnh viễn tài liệu và các file PDF.', { exact: true }).waitFor()
      assert.equal(await p.getByRole('button', { name: 'Mở tài liệu', exact: true }).count(), 0)
      assert.equal(
        await p.getByRole('button', { name: 'Khôi phục tài liệu', exact: true }).count(),
        0,
      )
      assert.deepEqual(
        f.errors.filter(
          (e) => !e.includes('409 (Conflict)') && !e.includes('415 (Unsupported Media Type)'),
        ),
        [],
      )
    } finally {
      await f.context.close()
    }
  },
)

test('JSON import previews and creates the quiz directly', { timeout: 60000 }, async () => {
  const f = await workspace('teacher'), p = f.page
  try {
    await p.getByRole('button', { name: 'Chủ đề', exact: true }).click()
    await p.getByRole('button', { name: 'Quản lý chủ đề', exact: true }).click()
    await p.getByRole('button', { name: 'Biên soạn quiz', exact: true }).click()
    const input = p.getByLabel('Chọn hoặc đổi tệp câu hỏi', { exact: true })
    const items = Array.from({ length: 120 }, (_, index) => ({
      id: `Q${index}`, topic_id: 'FL01', stem: `Question ${index}`,
      options: { A: 'a', B: 'b', C: 'c', D: 'd' }, correct_option: 'A',
      explanation: 'Fixture explanation', sources: [{ document_id: 'PDF', pdf_page: 1 }],
    }))
    const upload = questions => input.setInputFiles({
      name: 'quiz_draft.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ questions })),
    })
    const action = p.getByRole('button', { name: 'Nhập và tạo quiz nháp (120 câu)', exact: true })
    await upload([...items, items[0], { ...items[0], id: 'INVALID', correct_option: null }])
    await p.getByText('Trùng trong tệp: 1', { exact: true }).waitFor()
    await p.locator('.quiz-import-card .scan-clean').getByText('Không phát hiện mã độc',{exact:true}).waitFor()
    const preview = p.locator('.academic-import-preview')
    const card = p.locator('.quiz-import-card')
    assert.ok((await preview.boundingBox()).width > (await card.boundingBox()).width * .9, 'Preview uses the full card width')
    await preview.scrollIntoViewIfNeeded()
    await screenshot(p, 'quiz-import-desktop.png')
    assert.equal(f.questions.length, 0)
    assert.equal(f.quizzes.length, 0)
    await action.click()
    await p.getByRole('heading', { name: 'Rà soát quiz bản 1' }).waitFor()
    assert.equal(f.questions.length, 120)
    assert.equal(f.quizzes[0].items.length, 120)
    const toggle=p.getByRole('switch',{name:'Cho sinh viên xem đáp án sau khi nộp'})
    assert.equal(await toggle.getAttribute('aria-checked'),'false')
    await toggle.click()
    await p.locator('.answer-policy [aria-checked=true]').waitFor()
    assert.equal(f.quizzes[0].show_answers,true)
    await upload(items)
    await p.getByText('Đã có: 120', { exact: true }).waitFor()
    await action.click()
    await p.getByRole('heading', { name: 'Rà soát quiz bản 2' }).waitFor()
    assert.equal(f.questions.length, 120)
    assert.equal(f.quizzes[1].items.length, 120)
    assert.equal(await toggle.getAttribute('aria-checked'),'false')
    await p.setViewportSize({ width: 390, height: 844 })
    await preview.scrollIntoViewIfNeeded()
    await screenshot(p, 'quiz-import-mobile.png')
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(f.errors, [])
  } finally { await f.context.close() }
})

async function singlePanels(page, viewer = 0) {
  assert.equal(await page.locator('.learning-insights').count(), 1, 'Only one learning path panel')
  assert.equal(await page.locator('.chat-panel').count(), 1, 'Only one chatbot panel')
  assert.equal(await page.locator('.pdf-viewer').count(), viewer, 'Only one PDF viewer')
}
async function openPdf(page, button, expectedPage) {
  await button.click()
  const viewer = page.locator('.pdf-viewer')
  await viewer.locator(`.pdf-page[data-page="${expectedPage}"] .pdf-text`).waitFor()
  assert.equal(
    await viewer.getByLabel('Trang PDF', { exact: true }).inputValue(),
    String(expectedPage),
  )
  await viewer.scrollIntoViewIfNeeded()
  return viewer
}
async function screenshot(page, name) {
  if (!process.env.UI_SCREENSHOT_DIR) return
  const directory = path.resolve(process.env.UI_SCREENSHOT_DIR)
  await fs.mkdir(directory, { recursive: true })
  await page.screenshot({ path: path.join(directory, name), fullPage: true })
}

test('virtual reader keeps visible-only logs, Enter navigation, outline, search and mode/zoom position', { timeout: 90000 }, async () => {
  const { readerPdf } = require('./fixtures.cjs')
  const f = await workspace('student',false,{pdf:readerPdf(),count:160,kind:'textbook'}), p=f.page
  try {
    await openPdf(p,p.getByRole('button',{name:'Đọc tài liệu',exact:true}),2)
    await p.waitForTimeout(800)
    assert.deepEqual(f.events.filter(e=>e.type==='page_view').map(e=>e.pdf_page),[2],'Preloaded pages do not count')
    assert.ok(await p.locator('.pdf-page canvas').count()<8,'Long documents keep a bounded canvas window')
    assert.equal(await p.getByLabel('Chế độ đọc',{exact:true}).inputValue(),'continuous')
    const input=p.getByLabel('Trang PDF',{exact:true})
    await input.fill('150');await p.waitForTimeout(200)
    assert.equal(f.events.filter(e=>e.type==='page_view').length,1,'Typing does not navigate')
    await input.press('Enter');await p.locator('.pdf-page[data-page="150"][data-ready="true"]').waitFor()
    await p.getByRole('button',{name:'Mục lục',exact:true}).click()
    await p.getByRole('button',{name:'Last chapter',exact:true}).click()
    await p.locator('.pdf-page[data-page="160"][data-ready="true"]').waitFor()
    await p.getByRole('button',{name:'Mục lục',exact:true}).click()
    await p.getByRole('button',{name:'Tìm trong PDF',exact:true}).click()
    await p.getByLabel('Tìm văn bản trong PDF',{exact:true}).fill('Reader page 120.')
    await p.getByLabel('Tìm văn bản trong PDF',{exact:true}).press('Enter')
    await p.getByText('1/1 kết quả · trang PDF 120',{exact:true}).waitFor()
    await p.locator('.pdf-page[data-page="120"][data-ready="true"]').waitFor()
    await p.getByLabel('Tìm văn bản trong PDF',{exact:true}).fill('Searchable')
    await p.getByLabel('Tìm văn bản trong PDF',{exact:true}).press('Enter')
    await p.getByText('1/159 kết quả · trang PDF 1',{exact:true}).waitFor()
    await p.getByRole('button',{name:'Kết quả sau',exact:true}).click()
    await p.getByText('2/159 kết quả · trang PDF 2',{exact:true}).waitFor()
    await p.getByRole('button',{name:'Kết quả trước',exact:true}).click()
    await p.getByText('1/159 kết quả · trang PDF 1',{exact:true}).waitFor()
    await p.getByLabel('Tìm văn bản trong PDF',{exact:true}).fill('Reader page 120.')
    await p.getByLabel('Tìm văn bản trong PDF',{exact:true}).press('Enter')
    await p.getByText('1/1 kết quả · trang PDF 120',{exact:true}).waitFor()
    await p.locator('.pdf-page[data-page="120"][data-ready="true"]').waitFor()
    const span=p.locator('.pdf-page[data-page="120"] .textLayer span').first()
    assert.ok((await span.boundingBox()).width>20,'Text layer has selectable geometry')
    assert.match(await span.evaluate(el=>{const r=document.createRange();r.selectNodeContents(el);getSelection().removeAllRanges();getSelection().addRange(r);return getSelection().toString()}),/Reader page 120/)
    await p.getByRole('button',{name:'Tìm trong PDF',exact:true}).click()
    for(const mode of ['single','continuous']){
      const options = p.locator('.pdf-display-options')
      if ((await options.getAttribute('open')) === null) await options.locator('summary').click()
      await p.getByLabel('Chế độ đọc',{exact:true}).selectOption(mode)
      await p.locator('.pdf-page[data-page="120"][data-ready="true"]').waitFor()
      assert.equal(await input.inputValue(),'120')
    }
    await p.getByLabel('Độ phóng PDF',{exact:true}).selectOption('page')
    await p.getByRole('button',{name:'Phóng to',exact:true}).click();await p.waitForTimeout(800)
    assert.equal(await input.inputValue(),'120')
    const before=f.events.length
    await p.locator('.pdf-scroll').evaluate(el=>el.scrollTop+=10);await p.waitForTimeout(650)
    assert.equal(f.events.length,before,'Pixel scrolling/zoom does not duplicate page events')
    await screenshot(p,'reader-desktop.png')
    await input.fill('3');await input.press('Enter');await p.locator('.pdf-page[data-page="3"] .pdf-text summary').click()
    await p.getByText('Trang này không có lớp văn bản để đọc trực tiếp; nội dung có thể nằm trong ảnh/scan.',{exact:true}).waitFor()
    assert.deepEqual(f.errors,[])
  }catch(error){console.log(error);await screenshot(p,'virtual-reader-failure.png');console.log(await p.locator('.pdf-search').allTextContents());throw error}finally{await f.context.close()}
})

test(
  'repeated PDF opens and page logs keep a single path/chat and do not reload guidance',
  { timeout: 120000 },
  async () => {
    const f = await workspace()
    try {
      await singlePanels(f.page)
      const beforePath = countRequests(f, '/learning-path'),
        beforePrediction = countRequests(f, '/engagement-forecast')
      const beforeDocs = countRequests(f, '/documents'),
        beforeResults = countRequests(f, '/results')
      for (let index = 0; index < 8; index++) {
        const eventStart = f.events.length
        const viewer = await openPdf(
          f.page,
          f.page.getByRole('button', { name: 'Đọc tài liệu', exact: true }),
          2,
        )
        await f.page.waitForFunction(() => !document.querySelector('.pdf-viewer [role="alert"]'))
        await new Promise((resolve) => setTimeout(resolve, 750))
        await f.page.waitForLoadState('networkidle')
        await singlePanels(f.page, 1)
        await waitForEventTotal(f, eventStart + 2)
        assert.equal(
          f.events.length - eventStart,
          2,
          'One open and one first page event per viewer session',
        )
        await viewer.getByRole('button', { name: 'Trang trước', exact: true }).click()
        await viewer.locator('.pdf-text')
          .getByText('Row arranges children horizontally.', { exact: true })
          .waitFor({ state: 'attached' })
        await new Promise((resolve) => setTimeout(resolve, 750))
        await f.page.waitForLoadState('networkidle')
        await waitForEventTotal(f, eventStart + 3)
        assert.equal(f.events.length - eventStart, 3, 'One event for the next visible page')
        await f.page.getByRole('button', { name: 'Về chủ đề', exact: true }).click()
        await singlePanels(f.page)
      }
      for (const suffix of ['/learning-path', '/documents', '/results']) {
        const expected = {
          '/learning-path': beforePath,
          '/documents': beforeDocs,
          '/results': beforeResults,
        }[suffix]
        assert.equal(countRequests(f, suffix), expected, `PDF logs must not reload ${suffix}`)
      }
      const eventGets = countRequests(f, '/events')
      assert.equal(eventGets, 0, 'Activity list is deferred until results; page events are still posted')
      assert.ok(
        countRequests(f, '/engagement-forecast') > beforePrediction,
        'Activity still invalidates risk data independently of the path',
      )
      await f.page.getByRole('button', { name: 'Kết quả', exact: true }).click()
      await f.page
        .getByText(`Hoạt động học tập của tôi (${f.events.length} sự kiện)`, { exact: true })
        .waitFor()
      assert.equal(countRequests(f, '/events'), eventGets + 1, 'Opening results loads the complete current event total')
      await f.page.getByRole('button', { name: 'Tiến độ học tập', exact: true }).click()
      await f.page.getByRole('button', { name: 'Lộ trình học tập', exact: true }).click()
      await f.page.locator('.studio-journey-detail').getByRole('button',{name:'Mở nội dung',exact:true}).click()
      await openPdf(
        f.page,
        f.page
          .locator('.learning-content')
          .getByRole('button', { name: 'Đọc tài liệu', exact: true }),
        2,
      )
      await singlePanels(f.page, 1)
      await f.page.getByRole('button', { name: 'Về chủ đề', exact: true }).click()
      await f.page.getByRole('button', { name: 'Lộ trình học tập', exact: true }).click()
      await f.page.getByRole('button', { name: 'Chatbox AI', exact: true }).click()
      await openPdf(
        f.page,
        f.page
          .locator('.chat-panel')
          .getByRole('button', { name: 'PDF regression fixture · trang 2', exact: true }),
        2,
      )
      await singlePanels(f.page, 1)
      await screenshot(f.page, 'pdf-workspace-desktop.png')
      await f.page.setViewportSize({ width: 390, height: 844 })
      assert.ok(
        await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'No mobile overflow',
      )
      await screenshot(f.page, 'pdf-workspace-mobile.png')
      assert.deepEqual(f.errors, [])
    } finally {
      await f.context.close()
    }
  },
)

test(
  'event retry preserves IDs; explicit refresh and quiz submission still update the path',
  { timeout: 60000 },
  async () => {
    // This scenario computes a forecast: the default not_ready fixture correctly disables it.
    const f = await workspace('student', true, {
      forecast: true,
      updatedForecast: { status: 'ok', risk_score: .4, data_origin: 'real', cutoff_end_at: '2026-11-17T17:00:00Z' },
    })
    try {
      const pathBefore = countRequests(f, '/learning-path')
      await openPdf(f.page, f.page.getByRole('button', { name: 'Đọc tài liệu', exact: true }), 2)
      await f.page.getByRole('button', { name: 'Thử lưu lại', exact: true }).waitFor()
      await f.page.getByRole('button', { name: 'Thử lưu lại', exact: true }).click()
      await f.page.waitForLoadState('networkidle')
      assert.equal(f.batches[1][0].client_event_id, f.batches[0][0].client_event_id)
      assert.equal(f.events.length, 2)
      assert.equal(countRequests(f, '/learning-path'), pathBefore)
      await f.page.getByRole('button', { name: 'Về chủ đề', exact: true }).click()
      await f.page.getByRole('button', { name: 'Tiến độ học tập', exact: true }).click()
      await f.page.getByText('Chưa có dự báo mới.', { exact: false }).waitFor()
      const compute = f.page.locator('.risk-panel').getByRole('button', { name: 'Cập nhật đánh giá', exact: true })
      assert.equal(await compute.isEnabled(), true)
      const pathRefreshed = f.page.waitForResponse(response =>
        response.request().method() === 'GET' && response.url().endsWith('/learning-path'))
      await compute.click()
      await pathRefreshed
      await f.page.waitForLoadState('networkidle')
      assert.equal(f.requests.filter(r => r.method === 'POST' && r.path.endsWith('/engagement-forecast')).length, 1)
      assert.equal(countRequests(f, '/learning-path'), pathBefore + 1)
      await f.page.getByRole('button', { name: 'Nội dung học phần', exact: true }).click()
      await f.page.getByRole('button', { name: 'Vào học', exact: true }).click()
      await f.page.getByRole('button', { name: 'Làm quiz', exact: true }).click()
      await f.page.getByRole('button', { name: 'Bắt đầu làm', exact: true }).click()
      await f.page.getByRole('radio').first().check()
      await f.page.getByRole('button', { name: 'Nộp và xem kết quả', exact: true }).click()
      await f.page.getByRole('button', { name: 'Xác nhận nộp', exact: true }).click()
      await f.page.getByRole('button', { name: 'Tiến độ học tập', exact: true }).click()
      await f.page.getByRole('button', { name: 'Lộ trình học tập', exact: true }).click()
      await f.page
        .locator('.learning-insights')
        .getByText('Đã đạt quiz', { exact: true }).filter({ visible: true })
        .waitFor()
      await singlePanels(f.page)
      assert.ok(countRequests(f, '/learning-path') > pathBefore + 1)
      // The deliberately failed HTTP request may emit one resource error; React errors remain forbidden.
      assert.deepEqual(
        f.errors.filter((error) => !error.includes('503 (Service Unavailable)')),
        [],
      )
    } finally {
      await f.context.close()
    }
  },
)

test(
  'teacher PDF viewing keeps RAG controls and does not write student events',
  { timeout: 60000 },
  async () => {
    const f = await workspace('teacher')
    try {
      for (let index = 0; index < 3; index++) {
        await openPdf(f.page, f.page.getByRole('button', { name: 'Xem PDF', exact: true }), 1)
        assert.ok((await f.page.locator('.pdf-viewer canvas').boundingBox()).height <= await f.page.locator('.pdf-scroll').evaluate(el=>el.clientHeight),'A slide fits vertically when first opened')
        assert.equal(await f.page.locator('.learning-insights').count(), 0)
        assert.equal(await f.page.locator('.rag-document').count(), 1)
        await f.page.getByRole('button', { name: 'Về tài liệu', exact: true }).click()
      }
      assert.equal(f.batches.length, 0)
      assert.deepEqual(f.errors, [])
    } finally {
      await f.context.close()
    }
  },
)

test(
  'quiz choices survive PDF navigation and browser Back; logout can be cancelled',
  { timeout: 60000 },
  async () => {
    const f = await workspace()
    try {
      await f.page.getByRole('button', { name: 'Làm quiz', exact: true }).click()
      await f.page.getByRole('button', { name: 'Bắt đầu làm', exact: true }).click()
      await f.page.getByRole('radio').first().check()
      const reject = (dialog) => dialog.dismiss()
      f.page.on('dialog', reject)
      await f.page.locator('.site-header .sidebar-profile').click()
      await f.page.getByRole('button', { name: 'Đăng xuất', exact: true }).click()
      assert.equal(await f.page.getByRole('radio').first().isChecked(), true)
      assert.equal(f.requests.filter((r) => r.path === '/auth/logout').length, 0)
      f.page.off('dialog', reject)
      await f.page.getByRole('button', { name: 'Về chủ đề', exact: true }).click()
      await openPdf(f.page, f.page.getByRole('button', { name: 'Đọc tài liệu', exact: true }), 2)
      await f.page.goBack()
      await f.page.getByRole('button', { name: 'Làm quiz', exact: true }).click()
      assert.equal(
        await f.page.getByRole('radio').first().isChecked(),
        true,
        'Unsaved choice is retained within the course/topic',
      )
      await f.page.getByRole('button', { name: 'Tiến độ học tập', exact: true }).click()
      await f.page.getByRole('button', { name: 'Nội dung học phần', exact: true }).click()
      await f.page.getByRole('button', { name: 'Vào học', exact: true }).click()
      await f.page.getByRole('button', { name: 'Làm quiz', exact: true }).click()
      assert.equal(await f.page.getByRole('radio').first().isChecked(), true)
      await f.page.getByRole('button', { name: 'Kết quả', exact: true }).click()
      await f.page.getByRole('button', { name: 'Làm tiếp', exact: true }).click()
      await f.page
        .getByText('Hãy lưu hoặc đóng bài đang làm trước khi mở bài khác từ lịch sử.', {
          exact: true,
        })
        .waitFor()
      await f.page.getByRole('button', { name: 'Nội dung học phần', exact: true }).click()
      await f.page.getByRole('button', { name: 'Vào học', exact: true }).click()
      await f.page.getByRole('button', { name: 'Làm quiz', exact: true }).click()
      assert.equal(await f.page.getByRole('radio').first().isChecked(), true)
      f.page.once('dialog', (dialog) => dialog.accept())
      await f.page.locator('.site-header .sidebar-profile').click()
      await f.page.getByRole('button', { name: 'Đăng xuất', exact: true }).click()
      await f.page.getByRole('button', { name: 'Đăng nhập', exact: true }).waitFor()
      assert.ok(f.requests.some((r) => r.method === 'POST' && r.path === '/auth/logout'))
      assert.deepEqual(f.errors, [])
    } finally {
      await f.context.close()
    }
  },
)

test(
  'teacher question draft stays when leaving the quiz editor within a topic',
  { timeout: 60000 },
  async () => {
    const f = await workspace('teacher')
    try {
      await f.page.getByRole('button', { name: 'Chủ đề', exact: true }).click()
      await f.page.getByRole('button', { name: 'Quản lý chủ đề', exact: true }).click()
      await f.page.getByRole('button', { name: 'Biên soạn quiz', exact: true }).click()
      await f.page.getByText('Thêm câu hỏi cho kỹ năng', { exact: true }).click()
      await f.page.getByLabel('Câu hỏi', { exact: true }).fill('Câu hỏi đang biên soạn')
      await f.page.getByRole('button', { name: 'Về chủ đề', exact: true }).click()
      await f.page.getByRole('button', { name: 'Biên soạn quiz', exact: true }).click()
      assert.equal(
        await f.page.getByLabel('Câu hỏi', { exact: true }).inputValue(),
        'Câu hỏi đang biên soạn',
      )
      f.page.once('dialog', (dialog) => dialog.dismiss())
      await f.page.locator('.site-header .sidebar-profile').click()
      await f.page.getByRole('button', { name: 'Đăng xuất', exact: true }).click()
      assert.equal(
        await f.page.getByLabel('Câu hỏi', { exact: true }).inputValue(),
        'Câu hỏi đang biên soạn',
      )
      assert.deepEqual(f.errors, [])
    } finally {
      await f.context.close()
    }
  },
)

test(
  'teacher report refreshes when reopened after learning activity',
  { timeout: 60000 },
  async () => {
    const f = await workspace('teacher')
    try {
      await f.page.getByRole('button', { name: 'Báo cáo', exact: true }).click()
      await f.page.getByRole('combobox', { name: 'Lớp học', exact: true }).selectOption('run-fixture')
      await f.page.locator('.student-report summary').first().click()
      await f.page.getByText('1 lượt xem trang · 0 bài làm', { exact: true }).waitFor()
      await f.page.getByRole('button', { name: 'Chủ đề', exact: true }).click()
      await f.page.getByRole('button', { name: 'Báo cáo', exact: true }).click()
      await f.page.locator('.student-report summary').first().click()
      await f.page.getByText('2 lượt xem trang · 0 bài làm', { exact: true }).waitFor()
      assert.equal(countRequests(f, '/report'), 2)
      assert.deepEqual(f.errors, [])
    } finally {
      await f.context.close()
    }
  },
)

test('compact PDF workspace preserves reading height with display menu and class selector', {timeout:90000}, async()=>{
 const {readerPdf}=require('./fixtures.cjs')
 const f=await workspace('student',false,{pdf:readerPdf(),count:160,kind:'textbook',switchPracticeRun:true}),p=f.page
 const dimensions=[]
 try{
  await openPdf(p,p.getByRole('button',{name:'Đọc tài liệu',exact:true}),2)
  await waitForEventTotal(f,2)
  await p.evaluate(()=>document.fonts.ready)
  await p.waitForLoadState('networkidle')
  for(const width of [1920,1280,390]){
   await p.setViewportSize({width,height:900})
   await p.waitForFunction(()=>![...document.querySelectorAll('.learning-content > [role="status"]')]
    .some(el=>el.textContent.includes('Đang gửi')))
   const scroll=p.locator('.reader-v2 .pdf-scroll')
   const before=await scroll.boundingBox()
   const summary=p.locator('.pdf-display-options > summary')
   await summary.click()
   await p.getByRole('combobox',{name:'Chế độ đọc',exact:true}).waitFor()
   const opened=await scroll.boundingBox()
   dimensions.push({width,closed:before,opened})
   await screenshot(p,`reader-menu-${width}.png`)
   if(process.env.UI_SCREENSHOT_DIR)await fs.writeFile(path.join(process.env.UI_SCREENSHOT_DIR,'reader-dimensions.json'),JSON.stringify(dimensions,null,2))
   if(!process.env.UI_LAYOUT_BASELINE){
    assert.ok(Math.abs(before.height-opened.height)<2,'Menu overlays the PDF instead of shrinking it')
    assert.ok(opened.height>=(width>=1280?500:400),`Reading surface has enough height at ${width}`)
    const menu=await p.locator('.pdf-display-controls').boundingBox()
    assert.ok(menu.x>=0&&menu.x+menu.width<=width+1,'Menu fits viewport')
    await summary.press('Escape')
    assert.equal(await p.locator('.pdf-display-options').getAttribute('open'),null)
    await summary.click()
    await p.locator('.pdf-document-heading strong').click()
    assert.equal(await p.locator('.pdf-display-options').getAttribute('open'),null)
   }else{await summary.click()}
   await screenshot(p,`reader-compact-${width}.png`)
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  }
  if(!process.env.UI_LAYOUT_BASELINE){
   await p.setViewportSize({width:1280,height:900})
   assert.equal(await p.locator('.course-context').getByRole('combobox',{name:'Lớp học',exact:true}).count(),1)
   await p.getByRole('button',{name:'Chatbox AI',exact:true}).click()
   await p.getByLabel('Câu hỏi cho trợ giảng · tối đa 2000 ký tự',{exact:true}).fill('Bản nháp trong khi đọc PDF')
   const rect=await p.locator('.reader-v2 .pdf-scroll').boundingBox()
   assert.ok(rect.height>=500,'Chat does not consume PDF reading height')
   await screenshot(p,'reader-chat-1280.png')
  }
  assert.deepEqual(f.errors,[])
  if(process.env.UI_SCREENSHOT_DIR)await fs.writeFile(path.join(process.env.UI_SCREENSHOT_DIR,'reader-dimensions.json'),JSON.stringify(dimensions,null,2))
 }finally{await f.context.close()}
})

test('mobile reader/chat/citation and drawer preserve the reading session and draft', {timeout:60000}, async()=>{
 const f=await workspace(),p=f.page
 try{
  await p.setViewportSize({width:390,height:844})
  await openPdf(p,p.getByRole('button',{name:'Đọc tài liệu',exact:true}),2)
  await p.waitForTimeout(750)
  const opens=f.events.filter(e=>e.type==='document_open').length
  await p.getByRole('button',{name:'Chatbox AI',exact:true}).click()
  const question=p.getByLabel('Câu hỏi cho trợ giảng · tối đa 2000 ký tự',{exact:true})
  await p.locator('.chat-citations').getByRole('button').waitFor()
  await question.fill('Giữ nguyên câu hỏi đang nhập')
  assert.equal(await question.inputValue(),'Giữ nguyên câu hỏi đang nhập')
  await p.locator('.chat-citations').getByRole('button').click()
  await p.locator('.pdf-page[data-page="2"][data-ready="true"]').waitFor()
  await p.getByRole('button',{name:'Trở lại hội thoại',exact:true}).click()
  assert.equal(await question.inputValue(),'Giữ nguyên câu hỏi đang nhập')
  await p.getByRole('button',{name:'Đóng trợ giảng',exact:true}).click()
  for(const width of [375,390,768,1024,1280,1440]){
   await p.setViewportSize({width,height:900})
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`Reader fits ${width}`)
   await screenshot(p,`reader-${width}.png`)
  }
  await p.setViewportSize({width:390,height:844})
  await p.getByRole('button',{name:'Điều hướng học phần',exact:true}).click()
  const drawer=p.locator('.course-drawer');await drawer.waitFor()
  await p.keyboard.press('Tab');assert.ok(await drawer.evaluate(el=>el.contains(document.activeElement)))
  await drawer.getByRole('button',{name:'Kết quả',exact:true}).click()
  await p.goBack();await p.locator('.pdf-page[data-page="2"][data-ready="true"]').waitFor();await p.waitForTimeout(750)
  assert.equal(f.events.filter(e=>e.type==='document_open').length,opens,'Back/remount does not invent a new reading session')
  await p.getByText('Tùy chọn hiển thị', {exact:true}).click()
  await p.getByRole('button',{name:'Tập trung',exact:true}).click();assert.ok(await p.locator('.pdf-viewer').evaluate(el=>el.classList.contains('is-focused')))
  assert.equal(await p.locator('.site-header').isVisible(),false,'Focus mode removes background controls from keyboard navigation')
  await p.keyboard.press('Tab');assert.ok(await p.locator('.pdf-viewer').evaluate(el=>el.contains(document.activeElement)))
  await p.getByRole('button',{name:'Thoát tập trung',exact:true}).click()
  assert.deepEqual(f.errors,[])
 }finally{await f.context.close()}
})

test('tutor desktop focus, compact citations, internal scroll and PDF context retry', {timeout:60000}, async()=>{
 const reader={chatFailOnce:true},f=await workspace('student',false,reader),p=f.page
 try{
  await p.setViewportSize({width:1440,height:900})
  await openPdf(p,p.getByRole('button',{name:'Đọc tài liệu',exact:true}),2)
  const before=await p.evaluate(()=>scrollY)
  await p.getByRole('button',{name:'Chatbox AI',exact:true}).click()
  const input=p.getByLabel('Câu hỏi cho trợ giảng · tối đa 2000 ký tự',{exact:true})
  await input.waitFor();await p.waitForFunction(()=>document.activeElement?.tagName==='TEXTAREA')
  const rect=await input.boundingBox();assert.ok(rect.y>=0&&rect.y+rect.height<=900)
  assert.equal(await p.evaluate(()=>scrollY),before,'Opening chat does not scroll the document')
  assert.equal(await p.locator('.chat-citations blockquote').count(),0)
  assert.match(await p.locator('.chat-citations button').innerText(),/PDF regression fixture · trang 2/)
  assert.equal(await p.locator('.chat-help').evaluate(el=>el.open),false)
  await input.fill('Nháp xuống dòng')
  await input.press('Shift+Enter')
  assert.equal(await input.inputValue(), 'Nháp xuống dòng\n')
  await input.dispatchEvent('keydown', {key:'Enter', code:'Enter', isComposing:true})
  assert.equal(reader.chatPosts?.length || 0, 0, 'IME composition never submits')
  await input.fill('Giải thích bài này')
  await input.press('Enter')
  await p.getByRole('alert').filter({hasText:'Provider fixture'}).waitFor()
  assert.equal(await input.inputValue(),'')
  assert.equal(await p.getByLabel('Tin nhắn trợ giảng',{exact:true}).getByText('Bạn: Giải thích bài này',{exact:true}).count(),1)
  const original=reader.chatPosts[0]
  assert.equal(original.document_version_id,'version-fixture');assert.equal(original.pdf_page,2)
  await p.getByRole('button',{name:'Đóng trợ giảng',exact:true}).click()
  await p.getByRole('button',{name:'Chatbox AI',exact:true}).click()
  assert.equal(await input.inputValue(),'')
  await p.getByRole('button',{name:'Thử lại câu hỏi này',exact:true}).click()
  await p.waitForFunction(()=>document.querySelectorAll('.chat-turn').length===2 && !document.querySelector('.chat-send-spinner'))
  assert.equal(reader.chatPosts.length, 2, 'Enter and retry each submit once')
  assert.equal(reader.chatPosts[1].request_key,original.request_key,'Same context retries keep request key')
  const history=p.getByLabel('Tin nhắn trợ giảng',{exact:true})
  reader.chatTurns.push(...Array.from({length:20},(_,i)=>({...reader.chatTurns[0],id:`history-${i}`,
    question:`Câu hỏi fixture ${i}`,answer:'Giải thích từ nguồn kiểm thử. '.repeat(8)})))
  await p.getByLabel('Tùy chọn trợ giảng', {exact:true}).click()
  const historyBeforeMenu = await history.boundingBox()
  await p.getByText('Cuộc trò chuyện', {exact:true}).click()
  assert.equal(Math.round((await history.boundingBox()).height), Math.round(historyBeforeMenu.height),
    'Opening options does not shrink conversation')
  await p.getByRole('button',{name:'Tải lại chat',exact:true}).click()
  await p.waitForFunction(()=>document.querySelectorAll('.chat-turn').length>=20)
  await p.getByLabel('Tùy chọn trợ giảng', {exact:true}).focus()
  await p.keyboard.press('Escape')
  assert.equal(await p.locator('.chat-options').evaluate(el=>el.open), false)
  await history.evaluate(el=>{el.scrollTop=0})
  await history.hover();await p.mouse.wheel(0,1500);await p.waitForTimeout(150)
  assert.ok(await history.evaluate(el=>el.scrollTop>0),'Messages scroll inside the panel')
  assert.equal(await p.evaluate(()=>scrollY),before)
  await p.keyboard.press('Tab')
  for (const [width, height] of [[1280, 800], [1366, 768], [1440, 900], [1920, 1080]]) {
    await p.setViewportSize({width, height})
    const panel = await p.getByRole('complementary', {name: 'Trợ giảng học phần'}).boundingBox()
    const viewer = await p.locator('.reader-v2').boundingBox()
    const composer = await input.boundingBox()
    const conversation = await history.boundingBox()
    assert.ok(panel && viewer && composer, `Reader, tutor and composer visible at ${width}×${height}`)
    assert.ok(viewer.x + viewer.width <= panel.x + 1 && panel.x + panel.width <= width + 1,
      `Split columns fit at ${width}×${height}`)
    assert.ok(composer.y >= panel.y && composer.y + composer.height <= Math.min(height, panel.y + panel.height),
      `Composer fits at ${width}×${height}`)
    assert.ok(conversation.height >= panel.height * .55,
      `Conversation has most of the panel at ${width}×${height}`)
    const context = p.locator('.chat-context')
    assert.match(await context.innerText(), /trang 2/)
    assert.ok(await context.evaluate(el => el.scrollWidth <= el.clientWidth && el.clientHeight < 36),
      `PDF context stays on one line at ${width}×${height}`)
    const send = await p.locator('.chat-send').boundingBox()
    assert.equal(send.width, send.height, 'Send control is circular')
    await screenshot(p, `tutor-desktop-${width}.png`)
  }
  await p.getByRole('button', {name: 'Trang trước', exact: true}).click()
  await p.locator('.pdf-page[data-page="1"][data-ready="true"]').waitFor()
  await p.locator('.chat-citations button').first().click()
  await p.locator('.pdf-page[data-page="2"][data-ready="true"]').waitFor()
  assert.equal(f.errors.length,1,'Only the deliberately failed provider request is logged')
  assert.match(f.errors[0],/503/)
 }finally{await f.context.close()}
})

test('tutor clears composer while waiting and retries from history without losing a new draft', {timeout:60000}, async()=>{
 let release
 const reader={chatFailOnce:true,chatGate:new Promise(resolve=>{release=resolve})}
 const f=await workspace('student',false,reader),p=f.page
 try{
  await openPdf(p,p.getByRole('button',{name:'Đọc tài liệu',exact:true}),2)
  await p.getByRole('button',{name:'Chatbox AI',exact:true}).click()
  const input=p.getByLabel('Câu hỏi cho trợ giảng · tối đa 2000 ký tự',{exact:true})
  await p.locator('.chat-history .chat-turn').first().waitFor()
  await input.fill('Giải thích bài này')
  await input.press('Enter')
  await p.getByText('Trợ giảng đang tìm nguồn và trả lời…',{exact:true}).waitFor()
  assert.equal(await input.inputValue(),'')
  assert.equal(reader.chatPosts.length,1)
  const original=reader.chatPosts[0]
  release()
  await p.getByRole('alert').filter({hasText:'Provider fixture'}).waitFor()
  await input.fill('Nháp câu hỏi khác chưa gửi')
  await p.getByRole('button',{name:'Thử lại câu hỏi này',exact:true}).click()
  await p.waitForFunction(()=>!document.querySelector('.chat-send-spinner'))
  assert.equal(await input.inputValue(),'Nháp câu hỏi khác chưa gửi')
  assert.equal(reader.chatPosts.length,2)
  assert.equal(reader.chatPosts[1].request_key,original.request_key)
  assert.equal(reader.chatPosts[1].document_version_id,original.document_version_id)
  assert.equal(reader.chatPosts[1].pdf_page,original.pdf_page)
  assert.equal(await p.getByLabel('Tin nhắn trợ giảng',{exact:true}).getByText('Bạn: Giải thích bài này',{exact:true}).count(),1)
  reader.chatFailOnce=true
  await input.press('Enter')
  await p.getByRole('alert').filter({hasText:'Provider fixture'}).waitFor()
  await input.fill('Câu tiếp theo vẫn gửi được')
  await input.press('Enter')
  await p.waitForFunction(()=>!document.querySelector('.chat-send-spinner'))
  assert.equal(await p.getByLabel('Tin nhắn trợ giảng',{exact:true}).getByText('Bạn: Nháp câu hỏi khác chưa gửi',{exact:true}).count(),1)
  assert.equal(await p.getByRole('button',{name:'Thử lại câu hỏi này',exact:true}).count(),1)
 }finally{release();await f.context.close()}
})

test('teacher OCR is a local draft until explicit review and preserves text on engine error',{timeout:60000},async()=>{
 let ocrCalls=0,patches=[]
 const text='Học máy có giám sát dùng dữ liệu có nhãn. Labeled dataset.'
 const state={enabled:true,legacy:false,status:'needs_review',document_status:'published',usable_pages:0,total_pages:3,counts:{automatic:0,checked:0,needs_review:1,excluded:0}}
 const source={pdf_page:2,revision:'a'.repeat(64),state:'needs_review',issues:['contains_images'],usable_segments:0,text:'',has_transcription:false,text_only:false}
 const f=await workspace('teacher',false,{onPage:async p=>{
  await p.route('**/api/v1/document-versions/*/rag',route=>route.fulfill({json:state}))
  await p.route('**/api/v1/document-versions/*/rag/pages?*',route=>route.fulfill({json:{items:[source],total:1,limit:10,offset:0}}))
  await p.route('**/api/v1/document-versions/*/rag/pages/2/ocr',async route=>{
   ocrCalls++
   assert.deepEqual(route.request().postDataJSON(),{revision:source.revision})
   await route.fulfill(ocrCalls===1?{status:503,json:{error:{code:'OCR_UNAVAILABLE',message:'OCR fixture chưa sẵn sàng.'}}}:{json:{text,confidence:58,truncated:true,status:'draft',languages:['vie','eng'],document_version_id:'version-fixture',pdf_page:2,revision:source.revision}})
  })
  await p.route('**/api/v1/document-versions/*/rag/pages/2',async route=>{patches.push(route.request().postDataJSON());await route.fulfill({json:state})})
 }}),p=f.page
 try{
  const detail=p.locator('.workspace-document-detail:visible')
  await detail.getByRole('button',{name:'Kiểm tra nguồn',exact:true}).click()
  await detail.getByText('Thêm bản phiên chép cho trang 2',{exact:true}).click()
  const input=detail.getByLabel('Văn bản đã đối chiếu (20–3500 ký tự)',{exact:true})
  await input.fill('Phiên chép đang soạn phải được giữ khi OCR lỗi.')
  const ocr=detail.getByRole('button',{name:'Đọc chữ từ ảnh (OCR Việt–Anh)',exact:true})
  await ocr.click()
  await detail.getByRole('alert').filter({hasText:'OCR fixture'}).waitFor()
  assert.equal(await input.inputValue(),'Phiên chép đang soạn phải được giữ khi OCR lỗi.')
  await ocr.click()
  await detail.getByRole('status').filter({hasText:'Đã tạo bản nháp OCR local'}).waitFor()
  assert.equal(await input.inputValue(),text)
  assert.equal(patches.length,0,'OCR never approves a source automatically')
  assert.match(await detail.getByRole('status').filter({hasText:'Đã tạo bản nháp OCR local'}).innerText(),/3500 ký tự đầu/)
  await input.fill(text+' Đã đối chiếu PDF.')
  await detail.getByRole('button',{name:'Lưu phiên chép và cho phép trang',exact:true}).click()
  await p.waitForLoadState('networkidle')
  assert.equal(patches.length,1)
  assert.equal(patches[0].transcription_origin,'ocr')
  assert.equal(patches[0].revision,source.revision)
  assert.equal(patches[0].transcription,text+' Đã đối chiếu PDF.')
 }finally{await f.context.close()}
})

test('tutor mobile keeps composer visible and draft while closing, without forcing focus', {timeout:60000}, async()=>{
 const f=await workspace(),p=f.page
 try{
  for(const width of [375,390,768,1024]){
   await p.setViewportSize({width,height:844})
   await p.getByRole('button',{name:'Chatbox AI',exact:true}).click()
   const input=p.getByLabel('Câu hỏi cho trợ giảng · tối đa 2000 ký tự',{exact:true})
   await input.waitFor()
   assert.equal(await input.evaluate(el=>el===document.activeElement),false,'Mobile does not force the software keyboard')
   const rect=await input.boundingBox();assert.ok(rect.y>=0&&rect.y+rect.height<=844,`Composer visible at ${width}`)
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
   await input.fill('Bản nháp vẫn còn')
   await screenshot(p,`tutor-${width}.png`)
   await p.getByRole('button',{name:'Đóng trợ giảng',exact:true}).click()
   await p.getByRole('button',{name:'Chatbox AI',exact:true}).click()
   assert.equal(await input.inputValue(),'Bản nháp vẫn còn')
   await p.getByRole('button',{name:'Đóng trợ giảng',exact:true}).click()
  }
  assert.deepEqual(f.errors,[])
 }finally{await f.context.close()}
})

test('page-list fallback, scan notice, search empty and withdrawn PDF have usable return paths',{timeout:60000},async()=>{
 const reader={},f=await workspace('student',false,reader),p=f.page
 try{
  await openPdf(p,p.getByRole('button',{name:'Đọc tài liệu',exact:true}),2)
  await p.getByRole('button',{name:'Mục lục',exact:true}).click()
  await p.locator('.pdf-page-list').getByRole('button',{name:'1',exact:true}).click()
  await p.locator('.pdf-page[data-page="1"][data-ready="true"]').waitFor()
  await p.getByRole('button',{name:'Mục lục',exact:true}).click()
  await p.getByRole('button',{name:'Tìm trong PDF',exact:true}).click()
  await p.getByLabel('Tìm văn bản trong PDF',{exact:true}).fill('no-such-phrase')
  await p.getByLabel('Tìm văn bản trong PDF',{exact:true}).press('Enter')
  await p.getByText('Không tìm thấy trong lớp văn bản của PDF. Nội dung nằm trong ảnh/scan có thể không tìm được.',{exact:true}).waitFor()
  await p.getByRole('button',{name:'Về chủ đề',exact:true}).click()
  reader.denied=true
  await p.getByRole('button',{name:'Đọc tài liệu',exact:true}).click()
  await p.getByRole('alert').filter({hasText:'Không thể tải PDF:'}).waitFor()
  await p.getByRole('button',{name:'Về chủ đề',exact:true}).click()
  await p.getByRole('heading',{name:'FL01 · Layout',exact:true}).waitFor()
  assert.deepEqual(f.errors.filter(e=>!e.includes('404 (Not Found)')),[])
 }finally{await f.context.close()}
})

test('quiz save errors retain answers, retry works and submission requires explicit confirmation',{timeout:60000},async()=>{
 const reader={failSave:true,reveal:false},f=await workspace('student',false,reader),p=f.page
 try{
  await p.getByRole('button',{name:'Làm quiz',exact:true}).click();await p.getByRole('button',{name:'Bắt đầu làm',exact:true}).click()
  await p.getByRole('radio').first().check();await p.getByRole('button',{name:'Lưu bài làm',exact:true}).click()
  await p.getByText('Lưu tạm thời thất bại.',{exact:true}).waitFor();assert.ok(await p.getByRole('radio').first().isChecked())
  await p.getByRole('button',{name:'Thử lưu/nộp lại',exact:true}).click();await p.getByText('Đã lưu bài làm. Bạn có thể quay lại làm tiếp.',{exact:true}).waitFor()
  await p.getByRole('button',{name:'Nộp và xem kết quả',exact:true}).click()
  assert.equal(f.requests.filter(r=>r.path.endsWith('/submit')).length,0)
  await p.getByRole('button',{name:'Tiếp tục làm bài',exact:true}).click()
  await p.getByRole('button',{name:'Nộp và xem kết quả',exact:true}).click();await p.getByRole('button',{name:'Xác nhận nộp',exact:true}).click()
  await p.getByRole('heading',{name:'Kết quả bài làm',exact:true}).waitFor()
  assert.equal(f.requests.filter(r=>r.path.endsWith('/submit')).length,1)
  await p.getByRole('button', { name: 'Xem lại bài làm', exact: true }).click()
  await p.locator('.quiz-review-choice').getByText('Bạn đã chọn', { exact: true }).waitFor()
  assert.equal(await p.locator('.quiz-review').getByText(/Đáp án đúng|Nguồn PDF/).count(),0)
  reader.reveal=true
  await p.getByRole('button',{name:'Xem lại bài làm',exact:true}).click()
  await p.locator('.answer-key').waitFor()
  assert.equal(await p.locator('.answer-key strong').innerText(),'B')
  reader.reveal=false
  await p.getByRole('button',{name:'Xem lại bài làm',exact:true}).click()
  await p.locator('.answer-key').waitFor({state:'detached'})
  await p.getByRole('button', { name: 'Lịch sử', exact: true }).click()
  await p.getByRole('button', { name: 'Xem lại lần 1', exact: true }).waitFor()
  assert.equal(f.requests.filter(r=>r.path.endsWith('/attempts') && r.method === 'POST').length, 1)
  await p.getByRole('button', { name: 'Làm lại', exact: true }).click()
  await p.getByRole('heading', { name: 'Bài làm của bạn' }).waitFor()
  assert.equal(f.requests.filter(r=>r.path.endsWith('/attempts') && r.method === 'POST').length, 2)
  assert.deepEqual(f.errors.filter(e=>!e.includes('503 (Service Unavailable)')),[])
 }finally{await f.context.close()}
})

test('real local textbook uses a bounded canvas window and readable text at PDF page147',{timeout:90000,skip:!process.env.STUDYHUB_READER_PDF},async()=>{
 const data=await fs.readFile(process.env.STUDYHUB_READER_PDF),f=await workspace('teacher',false,{pdf:data,count:392,kind:'textbook'}),p=f.page
 try{
  const start=Date.now();await openPdf(p,p.getByRole('button',{name:'Xem PDF',exact:true}),1)
  const input=p.getByLabel('Trang PDF',{exact:true});await input.fill('147');await input.press('Enter')
  await p.locator('.pdf-page[data-page="147"][data-ready="true"]').waitFor()
  const count=await p.locator('.pdf-page canvas').count();assert.ok(count<8)
  assert.ok(await p.locator('.pdf-page[data-page="147"] .textLayer span').count()>10)
  await p.waitForTimeout(750)
  await p.reload({waitUntil:'networkidle'})
  await p.locator('.pdf-page[data-page="147"][data-ready="true"]').waitFor()
  assert.equal(await p.getByLabel('Trang PDF',{exact:true}).inputValue(),'147','Deep URL reload keeps the PDF page')
  await p.getByLabel('Độ phóng PDF',{exact:true}).selectOption('page');await p.locator('.pdf-page[data-page="147"][data-ready="true"]').waitFor()
  await screenshot(p,'real-textbook-147.png')
  if(process.env.UI_SCREENSHOT_DIR)await fs.writeFile(path.join(process.env.UI_SCREENSHOT_DIR,'real-textbook.json'),JSON.stringify({bytes:data.length,totalPages:392,page:147,canvases:count,elapsedMs:Date.now()-start,teacherEvents:f.events.length}))
  assert.equal(f.events.length,0);assert.deepEqual(f.errors,[])
 }finally{await f.context.close()}
})


test('skill availability hides unavailable practice and empty enrichment', {timeout:60000}, async () => {
  const fixture = await workspace('student', false, {skills:true, practiceAvailable:false})
  try {
    await fixture.page.getByRole('button', {name:'Lộ trình học tập',exact:true}).click()
    await fixture.page.locator('.studio-roadmap-skill-details').evaluate(el=>el.open=true)
    await fixture.page.locator('.skill-row-details').first().evaluate(el=>el.open=true)
    await fixture.page.getByText('Chưa có bài luyện tập.', {exact:true}).waitFor()
    assert.equal(await fixture.page.getByRole('button', {name:'Quiz ngắn · 3 câu',exact:true}).count(), 0)
    assert.equal(await fixture.page.getByRole('heading', {name:'Tầng 3: Mở rộng kiến thức',exact:true}).count(), 0)
  } finally { await fixture.context.close() }
})

test('pace radar and skill tiers handoff with short practice', {timeout:60000},async()=>{
 const f=await workspace('student',false,{skills:true,savedForecast:{status:'ok',risk_score:.4,predicted_score:.6,pace_status:'MODERATE',data_origin:'real',cutoff_end_at:null,shap_explanation:[{feature:'active_days',impact:'+12.0 điểm',label:'Số ngày có xem tài liệu',is_positive:true}]}})
 const p=f.page
 try {
  await p.getByText('Chưa xác định mức cảnh báo', {exact:false}).waitFor()
  for (const width of [390, 768, 1440]) {
    await p.setViewportSize({width, height: 900})
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await screenshot(p, `progress-${width}.png`)
  }
  await p.locator('.forecast-score').getByText('Điểm cảnh báo', {exact:true}).waitFor()
  await p.locator('.forecast-score strong').getByText('40', {exact:true}).waitFor()
  assert.equal(await p.locator('.forecast-score small').innerText(),'/ 100')
  await p.getByRole('button',{name:'Lộ trình học tập',exact:true}).click()
  assert.match(p.url(), /view=roadmap/)
  assert.equal(await p.getByRole('button',{name:'Lộ trình học tập',exact:true}).getAttribute('aria-current'), 'page')
  await p.getByRole('heading', { name: 'Lộ trình theo chủ đề' }).waitFor()
  await p.getByRole('button',{name:'Mở nội dung',exact:true}).first().click()
  assert.match(p.url(), /view=topic(?:&|$)/)
  await p.getByRole('button',{name:'Lộ trình học tập',exact:true}).click()
  assert.equal(await p.getByRole('heading', { name: 'Dự báo học tập' }).count(), 0)
  for (const width of [390, 768, 1440]) {
    await p.setViewportSize({width, height: 900})
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await screenshot(p, `roadmap-${width}.png`)
  }
  await p.locator('.studio-roadmap-skill-details').evaluate(el=>el.open=true)
  await p.getByRole('heading',{name:'Tầng 1: Củng cố nền tảng',exact:true}).waitFor()
  await p.locator('.skill-row-details').first().evaluate(el=>el.open=true)
  await p.getByRole('button',{name:'Quiz ngắn · 3 câu',exact:true}).click()
  await p.locator('fieldset').filter({hasText:'Câu luyện 1'}).waitFor()
  const practiceInput = await p.locator('.skill-row-details input[type=radio]').first().getAttribute('name')
  await p.getByLabel('Hiển thị kỹ năng',{exact:true}).selectOption('mastered')
  await p.getByText('Không có kỹ năng phù hợp với bộ lọc.',{exact:true}).waitFor()
  await p.getByLabel('Hiển thị kỹ năng',{exact:true}).selectOption('all')
  assert.equal(await p.locator('.skill-row-details input[type=radio]').first().getAttribute('name'),practiceInput,'Filtering keeps the current practice attempt')
  for(const name of ['1','2','3']) await p.locator(`input[name="practice-fixture${name}"]`).first().check()
  await p.getByRole('button',{name:'Nộp bài luyện tập',exact:true}).click()
  await p.getByText('Đúng 3/3 câu.',{exact:false}).waitFor()
  await p.getByRole('button',{name:'Hỏi trợ giảng về SK1',exact:true}).click()
  const input=p.getByLabel('Câu hỏi cho trợ giảng · tối đa 2000 ký tự',{exact:true})
  await input.waitFor()
  assert.match(await input.inputValue(),/Kỹ năng kiểm thử/)
  await p.getByRole('button',{name:'Gửi câu hỏi',exact:true}).click()
  assert.deepEqual(f.errors,[])
 }finally{await f.context.close()}
})


for (const scenario of [
  { name: '3/3 remains visible while loading and after mastery removes the skill', correct: 3, mastered: true },
  { name: '2/3 remains visible in the same tier and on return, with isolated class results', correct: 2 },
  { name: 'submit failure preserves answers and retries the same attempt, then refresh fails', correct: 2, submitError: true, refreshError: true },
]) {
  test(`skill practice: ${scenario.name}`, { timeout: 60000 }, async () => {
    let releaseRefresh
    const practiceRefresh = new Promise(resolve => { releaseRefresh = resolve })
    const f = await workspace('student', false, {
      skills: true, savedForecast: {status:'not_ready', risk_score:null},
      practiceCorrect: scenario.correct, practiceMastered: scenario.mastered,
      practiceSubmitError: scenario.submitError, practiceRefreshError: scenario.refreshError,
      switchPracticeRun: !scenario.mastered && !scenario.refreshError, practiceRefresh,
    })
    const p = f.page
    const submits = () => f.requests.filter(r => r.method === 'POST' && r.path.endsWith('/submit'))
    try {
      await p.getByRole('button', { name: 'Lộ trình học tập', exact: true }).click()
      await p.locator('.studio-roadmap-skill-details').evaluate(el=>el.open=true)
  await p.locator('.skill-row-details').first().evaluate(el=>el.open=true)
      await p.getByRole('button', { name: 'Quiz ngắn · 3 câu', exact: true }).click()
      for (const id of ['1', '2', '3']) await p.locator(`input[name="practice-fixture${id}"]`).nth(id === '3' && scenario.correct === 2 ? 1 : 0).check()
      const submit = p.getByRole('button', { name: 'Nộp bài luyện tập', exact: true })
      if (scenario.submitError) {
        await submit.click()
        await p.getByText('Lỗi nộp bài fixture', { exact: true }).waitFor()
        assert.equal(await p.locator('.skill-practice input:checked').count(), 3)
      }
      await submit.evaluate(button => {
        button.form.requestSubmit(button)
        button.form.requestSubmit(button)
      })
      const result = p.getByText(`Đúng ${scenario.correct}/3 câu.`, { exact: true })
      await result.waitFor()
      await p.getByText('Đang cập nhật lộ trình…', { exact: true }).waitFor()
      releaseRefresh()
      if (scenario.refreshError) await p.getByText('Lỗi tải lại lộ trình fixture', { exact: true }).waitFor()
      else await p.getByText('Đang cập nhật lộ trình…', { exact: true }).waitFor({ state: 'hidden' })
      assert.equal(await result.count(), 1)
      assert.ok(await result.isVisible())
      if (!scenario.refreshError) {
        for (const width of [1440, 390]) {
          await p.setViewportSize({ width, height: 900 })
          const resultBox = await p.locator('.practice-results').boundingBox()
          const topicsBox = await p.locator('.roadmap-topics').boundingBox()
          assert.ok(resultBox.y < topicsBox.y, 'Graded practice appears before the topic timeline')
          assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
          await result.scrollIntoViewIfNeeded()
          await screenshot(p, `practice-result-${scenario.correct}-${width}.png`)
        }
        await p.setViewportSize({ width: 1280, height: 900 })
      }
      assert.equal(await submit.count(), 0)
      assert.equal(await p.getByRole('button', { name: 'Quiz ngắn · 3 câu', exact: true }).count(), 0)
      assert.equal(submits().length, scenario.submitError ? 2 : 1)
      assert.ok(submits().every(r => r.path.endsWith('/skill-practices/practice-fixture/submit')))
      assert.equal(f.requests.filter(r => r.method === 'POST' && r.path.endsWith('/practice')).length, 1)
      if (scenario.mastered) await p.getByText('Kỹ năng đã đạt', { exact: true }).waitFor()
      if (!scenario.mastered && !scenario.refreshError) {
        await p.getByRole('button', { name: 'Hỏi trợ giảng về SK1', exact: true }).waitFor()
        await p.getByRole('button', { name: 'Nội dung học phần', exact: true }).click()
        await p.getByRole('button', { name: 'Lộ trình học tập', exact: true }).click()
        await result.waitFor()
        await p.reload()
        await p.getByRole('button', { name: 'Lộ trình học tập', exact: true }).click()
        await result.waitFor()
        assert.equal(submits().length, 1, 'Reload restores the graded result without resubmitting')
        await p.getByRole('button', { name: 'Tiến độ học tập', exact: true }).click()
        await p.getByRole('button', { name: /Xem bản demo dự báo.*RUN_OTHER/ }).click()
        await p.getByRole('button', { name: 'Lộ trình học tập', exact: true }).click()
      await p.locator('.studio-roadmap-skill-details').evaluate(el=>el.open=true)
  await p.locator('.skill-row-details').first().evaluate(el=>el.open=true)
        await p.getByRole('button', { name: 'Quiz ngắn · 3 câu', exact: true }).waitFor()
        assert.equal(await result.count(), 0)
      }
    } finally {
      releaseRefresh()
      await f.context.close()
    }
  })
}

test('skill practice: teacher workspace does not expose student practice', { timeout: 60000 }, async () => {
  const f = await workspace('teacher', false, {skills:true})
  try {
    assert.equal(await f.page.getByRole('button', { name: 'Quiz ngắn · 3 câu', exact: true }).count(), 0)
    assert.equal(f.requests.filter(r => r.method === 'POST' && r.path.endsWith('/practice')).length, 0)
  } finally { await f.context.close() }
})


test('learning studio sidebar and skill bench preserve the attempt across layout and filters', {timeout:60000}, async()=>{
 const f=await workspace('student',false,{skills:true,savedForecast:{status:'not_ready',risk_score:null}}),p=f.page
 try{
  await p.getByRole('button',{name:'Bàn học kỹ năng',exact:true}).click()
  await p.locator('.skill-bench').waitFor()
  assert.match(p.url(),/view=skills/)
  assert.equal(await p.locator('.learning-shell').evaluate(e=>e.classList.contains('nav-collapsed')),false)
  assert.equal(await p.getByRole('button',{name:'Điều hướng học phần',exact:true}).count(),0)
  await p.getByRole('button',{name:'Thu gọn điều hướng',exact:true}).click()
  await p.getByRole('button',{name:'Mở rộng điều hướng',exact:true}).click()
  assert.equal(await p.locator('.course-navigation .course-item-label').filter({hasText:'Bàn học kỹ năng'}).isVisible(),true)
  await p.getByRole('button',{name:'Quiz ngắn · 3 câu',exact:true}).click()
  const input=p.locator('input[name="practice-fixture1"]').first()
  await input.check()
  await p.getByLabel('Hiển thị kỹ năng',{exact:true}).selectOption('mastered')
  await p.getByText('Không có kỹ năng phù hợp với bộ lọc.',{exact:true}).waitFor()
  await p.getByLabel('Hiển thị kỹ năng',{exact:true}).selectOption('all')
  assert.ok(await input.isChecked())
  assert.equal(await p.locator('.learning-shell').evaluate(e=>e.classList.contains('nav-collapsed')),false)
  await p.getByRole('button',{name:'Lộ trình học tập',exact:true}).click()
  await p.getByRole('button',{name:'Bàn học kỹ năng',exact:true}).click()
  assert.ok(await input.isChecked())
  assert.equal(f.requests.filter(r=>r.method==='POST'&&r.path.endsWith('/practice')).length,1)
  await p.setViewportSize({width:390,height:844})
  await p.getByRole('button',{name:'Điều hướng học phần',exact:true}).click()
  await p.getByRole('dialog',{name:'Điều hướng học phần',exact:true}).waitFor()
  await p.keyboard.press('Escape')
  await p.getByRole('button',{name:'Lộ trình học tập',exact:true}).waitFor({state:'hidden'})
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.deepEqual(f.errors,[])
 }finally{await f.context.close()}
})

test('entry diagnostic config and student result stay separate from official quiz', async () => {
 for (const role of ['teacher','student']) {
  const f=await workspace(role,false,{listOnly:true}),p=f.page
  const items=Array.from({length:5},(_,i)=>({id:'entry-'+i,stem:'Entry question '+i,options:{A:'First',B:'Second',C:'Third',D:'Fourth'}}))
  const row={id:'entry-attempt',items,answers:{},graded_at:null,correct_count:null}
  try {
   await p.route('**/entry-assessment**',async route=>{
    const req=route.request()
    if(req.method()==='GET')return route.fulfill({json:role==='teacher'
     ?{configured:false,options:[{id:'quiz-fixture',title:'Entry source',count:5}]}
     :{configured:true,attempt:null}})
    if(req.method()==='PUT')return route.fulfill({json:{configured:true}})
    await route.fulfill({json:req.url().endsWith('/submit')?{...row,graded_at:'2026-12-12',correct_count:3}:row})
   })
   const side=p.locator('.course-navigation')
   await side.getByRole('button',{name:role==='teacher'?'Lớp học':'Tổng quan học phần',exact:true}).click()
   await p.getByRole('button',{name:'Đánh giá đầu kỳ',exact:true}).first().click()
   if(role==='teacher'){
    await p.getByLabel('Quiz nguồn').selectOption('quiz-fixture')
    await p.getByRole('button',{name:'Mở đánh giá đầu kỳ'}).click()
    await p.getByText('Đã mở đánh giá đầu kỳ cho lớp.').waitFor()
   }else{
    await p.getByRole('button',{name:'Bắt đầu đánh giá'}).click()
    for(let i=0;i<5;i++)await p.getByRole('group',{name:'Entry question '+i,exact:true}).getByRole('radio').nth(1).check()
    await p.getByRole('button',{name:'Nộp đánh giá đầu kỳ'}).click()
    await p.getByText('Kết quả đầu kỳ 3/5 câu đúng.').waitFor()
   }
  } finally {await f.context.close()}
 }
})

test('teacher schedules and removes a deadline from the class card', async () => {
  const f = await workspace('teacher', false, {listOnly:true})
  const p = f.page
  const item = {current:true, required:true, quiz_version_id:'quiz-fixture', topic_code:'FL01', title:'Layout', version:1}
  const changes = []
  try {
    await p.route('**/teaching/runs/run-fixture/quiz-schedule**', async route => {
      const req = route.request()
      if (new URL(req.url()).pathname.endsWith('/history')) return route.fulfill({json:{items:[
        {effective_at:'2026-12-12T10:00:00Z',due_at:'2026-12-24T16:00:00Z',required:false},
      ]}})
      if (req.method() === 'GET') return route.fulfill({json:{items:[item]}})
      const due = req.postDataJSON().due_local
      changes.push(due)
      await route.fulfill({json:{...item,due_local:due,due_at:due,required:req.postDataJSON().required}})
    })
    await p.locator('.course-navigation').getByRole('button',{name:'Lớp học',exact:true}).click()
    await p.getByRole('button',{name:'Đặt hạn nộp quiz'}).first().click()
    await p.getByLabel(/Hạn nộp FL01/).fill('2026-12-24T16:00')
    await p.getByRole('button',{name:'Lưu hạn nộp'}).click()
    await p.getByText(/Đã đặt hạn cho 1\/1/).waitFor()
    await p.getByLabel(/Yêu cầu FL01/).selectOption('false')
    await p.getByRole('button',{name:'Lưu hạn nộp'}).click()
    await p.getByText('Đã lưu hạn nộp.',{exact:true}).waitFor()
    await p.getByRole('button',{name:'Lịch sử thay đổi'}).click()
    await p.getByRole('list',{name:/Lịch sử FL01/}).getByText(/Tự chọn/).waitFor()
    await p.getByRole('button',{name:'Bỏ hạn nộp'}).click()
    await p.getByText(/Đã đặt hạn cho 0\/1/).waitFor()
    assert.deepEqual(changes,['2026-12-24T16:00','2026-12-24T16:00',null])
  } finally { await f.context.close() }
})

test('workspace account menu, library and teacher skills keep navigation predictable', {timeout:60000}, async()=>{
 for(const role of ['student','teacher']){
  const f=await workspace(role,false,{skills:true}),p=f.page
  try{
   const side=p.locator('.course-navigation')
   assert.equal(await p.locator('.site-header').getByRole('link',{name:'Hồ sơ cá nhân',exact:true}).isVisible(),false)
   assert.equal(await p.locator('.site-header').getByRole('link',{name:'Bảo mật tài khoản',exact:true}).isVisible(),false)
   assert.equal(await p.getByRole('link',{name:'Hướng dẫn',exact:true}).count(),0)
   await p.locator('.site-header .sidebar-profile').click()
   assert.equal(await p.locator('.site-header').getByRole('link',{name:'Hồ sơ cá nhân',exact:true}).getAttribute('href'),'/profile')
   assert.equal(await p.locator('.site-header').getByRole('link',{name:'Bảo mật tài khoản',exact:true}).isVisible(),true)
   await p.keyboard.press('Escape')
   assert.equal(await p.locator('.site-header').getByRole('link',{name:'Hồ sơ cá nhân',exact:true}).isVisible(),false)
   await side.getByRole('button',{name:role==='teacher'?'Kỹ năng':'Bàn học kỹ năng',exact:true}).click()
   assert.equal(await p.locator('.learning-shell').evaluate(el=>el.classList.contains('nav-collapsed')),false)
   await side.getByRole('button',{name:role==='teacher'?'Tài liệu':'Giáo trình & tài liệu',exact:true}).click()
   if(role==='student'){
    await p.locator('.studio-library-card').first().waitFor()
    assert.ok(await p.getByRole('button',{name:/^Đọc .* · bản /}).count()>0)
   }else{
    await p.locator('.studio-teacher-document').first().waitFor()
    assert.equal(await p.locator('.studio-source-details').first().evaluate(el=>el.open),false)
   }
   assert.deepEqual(f.errors,[])
  }finally{await f.context.close()}
 }
})

test('results show real graded attempts, filter without mutation and reopen the same quiz', {timeout:60000}, async()=>{
 const f=await workspace(),p=f.page
 try{
  await p.getByRole('button',{name:'Làm quiz',exact:true}).click()
  await p.getByRole('button',{name:'Bắt đầu làm',exact:true}).click()
  await p.getByRole('radio').first().check()
  await p.getByRole('button',{name:'Nộp và xem kết quả',exact:true}).click()
  await p.getByRole('button',{name:'Xác nhận nộp',exact:true}).click()
  await p.getByRole('heading',{name:'Kết quả bài làm',exact:true}).waitFor()
  await p.locator('.course-navigation').getByRole('button',{name:'Kết quả',exact:true}).click()
  await p.locator('.results-attempt').waitFor()
  assert.equal(await p.locator('.results-stats dd').first().innerText(),'1')
  assert.equal(await p.locator('.result-score > strong').innerText(),'100%')
  await p.getByLabel('Lọc bài làm',{exact:true}).selectOption('in_progress')
  await p.getByText('Không có bài làm phù hợp với bộ lọc.',{exact:true}).waitFor()
  await p.getByLabel('Lọc bài làm',{exact:true}).selectOption('completed')
  await p.getByRole('button',{name:'Xem kết quả',exact:true}).click()
  await p.getByRole('heading',{name:'Kết quả bài làm',exact:true}).waitFor()
  assert.equal(f.requests.filter(r=>r.path.endsWith('/submit') && r.method==='POST').length,1)
  assert.equal(f.requests.filter(r=>r.path.endsWith('/attempts') && r.method==='POST').length,1)
  assert.deepEqual(f.errors,[])
 }finally{await f.context.close()}
})

test('phase A: RAG list is lazy and only the opened document version loads', {timeout:60000}, async()=>{
 const f=await workspace('teacher',false,{listOnly:true,multiVersions:true}),p=f.page
 try{
  assert.equal(f.requests.filter(r=>r.path.endsWith('/rag')).length,0)
  const source=p.locator('.studio-source-details:visible').first()
  await source.locator(':scope > summary').click()
  await source.getByText('Chưa bật',{exact:false}).waitFor()
  assert.equal(f.requests.filter(r=>r.path.endsWith('/rag')).length,1)
  assert.ok(f.requests.filter(r=>r.path.endsWith('/rag')).every(r=>r.path==='/document-versions/version-fixture/rag'))
  await p.getByRole('button',{name:'Mở tài liệu',exact:true}).first().click()
  const detail=p.locator('.workspace-document-detail:visible')
  await detail.locator('.rag-scope > summary').click()
  await detail.getByLabel('Dùng toàn bộ tài liệu làm nguồn',{exact:true}).uncheck()
  await detail.getByLabel('Tên chương 1',{exact:true}).fill('Phạm vi đang sửa')
  await detail.locator('.studio-source-details > summary').click()
  await detail.locator('.studio-source-details > summary').click()
  assert.equal(await detail.getByLabel('Tên chương 1',{exact:true}).inputValue(),'Phạm vi đang sửa')
  assert.equal(f.requests.filter(r=>['POST','PUT','PATCH','DELETE'].includes(r.method)&&r.path.includes('/rag')).length,0)
  assert.deepEqual(f.errors,[])
 }finally{await f.context.close()}
})

test('phase A: synthetic forecast has no empty explanation disclosure', {timeout:60000}, async()=>{
 const f=await workspace('student',false,{demo:true,savedForecast:{status:'ok',risk_score:.2,threshold_exceeded:false,data_origin:'synthetic'}}),p=f.page
 try{
  const panel=p.locator('.risk-panel')
  // Method help now has real content for both models; absent SHAP must still
  // never render an empty "why" disclosure.
  assert.equal(await panel.getByText('Vì sao có dự báo này?',{exact:true}).count(),0)
  await panel.getByText('Cách hiểu kết quả',{exact:true}).click()
  const help=panel.locator('.forecast-help')
  assert.match(await help.innerText(),/cửa sổ 42 ngày/)
  assert.ok((await help.locator('p').allTextContents()).every(text=>text.trim().length>0))
  await p.locator('.risk-panel').getByText('Dữ liệu mô phỏng',{exact:true}).waitFor()
 }finally{await f.context.close()}
})

test('phase A: RAG polling stops on collapse and navigation, resumes once when visible', {timeout:60000}, async()=>{
 const f=await workspace('teacher',false,{listOnly:true,multiVersions:true,ragStatus:'processing',ragDelay:180}),p=f.page
 const count=()=>f.requests.filter(r=>r.path.endsWith('/rag')).length
 try{
  const source=p.locator('.studio-source-details:visible').first(),summary=source.locator(':scope > summary')
  const started=p.waitForRequest(r=>r.url().endsWith('/rag'))
  await summary.click();await started;await summary.click()
  const closed=count();await p.waitForTimeout(2400)
  assert.equal(count(),closed,'A response arriving after collapse must not start a timer')
  await summary.click()
  await source.getByText('Đang chuẩn bị nguồn',{exact:false}).waitFor()
  const opened=count();await p.waitForTimeout(2400)
  assert.equal(count(),opened+1,'One active panel owns one polling timer')
  await p.locator('.course-navigation').getByRole('button',{name:'Chủ đề',exact:true}).click()
  const left=count();await p.waitForTimeout(2400)
  assert.equal(count(),left,'Hidden document panels must stop polling')
  await p.locator('.course-navigation').getByRole('button',{name:'Tài liệu',exact:true}).click()
  await source.getByText('Đang chuẩn bị nguồn',{exact:false}).waitFor()
  await p.waitForTimeout(250)
  assert.equal(count(),left+1,'Returning refreshes the open panel once')
  assert.ok(f.requests.filter(r=>r.path.endsWith('/rag')).every(r=>r.path==='/document-versions/version-fixture/rag'))
  assert.equal(f.requests.filter(r=>r.path.includes('/rag')&&r.method!=='GET').length,0)
  assert.deepEqual(f.errors,[])
 }finally{await f.context.close()}
})

test('phase A: RAG status error is retryable without starting preparation', {timeout:60000}, async()=>{
 const f=await workspace('teacher',false,{listOnly:true,ragFailOnce:true}),p=f.page
 try{
  const source=p.locator('.studio-source-details:visible').first()
  await source.locator(':scope > summary').click()
  await source.getByRole('alert').getByText('Trạng thái nguồn tạm thời chưa sẵn sàng.',{exact:true}).waitFor()
  await source.getByRole('button',{name:'Tải lại trạng thái',exact:true}).click()
  await source.getByText('Chưa bật',{exact:false}).waitFor()
  assert.equal(await source.getByRole('alert').count(),0)
  assert.equal(f.requests.filter(r=>r.path.endsWith('/rag')).length,2)
  assert.equal(f.requests.filter(r=>r.path.includes('/rag')&&r.method!=='GET').length,0)
  assert.deepEqual(f.errors.filter(e=>!e.includes('503 (Service Unavailable)')),[])
 }finally{await f.context.close()}
})

test('chat restores latest conversation with messages after empty sessions and reload', {timeout:60000}, async()=>{
 const f=await workspace('student',false,{emptyLatest:true}),p=f.page
 try {
  for(let i=0;i<2;i++) {
   if(i)await p.reload()
   await p.getByRole('button',{name:'Chatbox AI',exact:true}).click()
   await p.locator('.chat-turn').filter({hasText:'Column?'}).waitFor()
   await p.getByRole('button',{name:'Đóng trợ giảng',exact:true}).click()
   await p.getByRole('button',{name:'Chatbox AI',exact:true}).click()
   await p.locator('.chat-turn').filter({hasText:'Column?'}).waitFor()
  }
  assert.deepEqual(f.errors,[])
 }finally{await f.context.close()}
})

test('phase C: journey selection survives tabs, browser history and isolates classes', {timeout:60000}, async()=>{
 const f=await workspace('student',false,{journeyTopics:true,switchPracticeRun:true,savedForecast:{status:'not_ready',risk_score:null}}),p=f.page
 try {
  const nav=p.locator('.course-navigation')
  await nav.getByRole('button',{name:'Lộ trình học tập',exact:true}).click()
  await p.locator('.studio-station').filter({hasText:'Chủ đề thứ hai'}).click()
  const selected=p.locator('.studio-station[aria-pressed=true]')
  assert.match(await selected.innerText(),/Chủ đề thứ hai/)
  await nav.getByRole('button',{name:'Bàn học kỹ năng',exact:true}).click()
  await nav.getByRole('button',{name:'Lộ trình học tập',exact:true}).click()
  assert.match(await selected.innerText(),/Chủ đề thứ hai/)
  await p.goBack(); await p.goForward()
  await p.locator('.studio-journey').waitFor()
  assert.match(await selected.innerText(),/Chủ đề thứ hai/)
  await screenshot(p,'phase-c-roadmap-desktop.png')
  await p.setViewportSize({width:390,height:844})
  await screenshot(p,'phase-c-roadmap-mobile.png')
  await p.setViewportSize({width:1280,height:900})
  await p.getByRole('combobox',{name:'Lớp học',exact:true}).selectOption('run-other')
  await p.locator('.studio-journey').waitFor()
  assert.match(await selected.innerText(),/Layout/)
  assert.deepEqual(f.errors,[])
 } finally {await f.context.close()}
})

test('phase C: teacher report load and retry do not reload documents or student results', {timeout:60000}, async()=>{
 const f=await workspace('teacher'),p=f.page
 try {
  const docs=countRequests(f,'/documents'),results=countRequests(f,'/results')
  await p.getByRole('button',{name:'Báo cáo',exact:true}).click()
  await p.getByRole('combobox',{name:'Lớp học',exact:true}).selectOption('run-fixture')
  await p.locator('.student-report').waitFor()
  assert.equal(countRequests(f,'/documents'),docs)
  assert.equal(countRequests(f,'/results'),results)
  await p.getByRole('button',{name:'Tài liệu',exact:true}).click()
  let failed=false
  await p.route('**/api/v1/course-runs/*/report?*',async route=>{
   if(!failed){failed=true;await route.fulfill({status:503,json:{error:{code:'TEST',message:'Báo cáo tạm thời chưa sẵn sàng'}}})}
   else await route.fallback()
  })
  await p.getByRole('button',{name:'Báo cáo',exact:true}).click()
  await p.getByRole('button',{name:'Thử tải lại dữ liệu',exact:true}).click()
  await p.locator('.student-report').waitFor()
  assert.equal(countRequests(f,'/documents'),docs)
  await screenshot(p,'phase-c-teacher-report.png')
 } finally {await f.context.close()}
})

test('phase C: activity list loads on results only; tab changes retain history and library', {timeout:60000}, async()=>{
 const f=await workspace(),p=f.page
 try {
  const counts=()=>({docs:countRequests(f,'/documents'),results:countRequests(f,'/results'),events:f.requests.filter(r=>r.path.endsWith('/events')&&r.method==='GET').length})
  const before=counts()
  assert.equal(before.events,0)
  const nav=p.locator('.course-navigation')
  await nav.getByRole('button',{name:'Giáo trình & tài liệu',exact:true}).click()
  await p.locator('.studio-library-card').waitFor()
  await screenshot(p,'phase-c-library-desktop.png')
  await p.setViewportSize({width:390,height:844});await screenshot(p,'phase-c-library-mobile.png');await p.setViewportSize({width:1280,height:900})
  await nav.getByRole('button',{name:'Kết quả',exact:true}).click()
  await p.getByText('Hoạt động học tập của tôi',{exact:false}).waitFor()
  await p.waitForLoadState('networkidle')
  assert.equal(counts().events,1)
  assert.equal(counts().docs,before.docs)
  assert.equal(counts().results,before.results)
  await nav.getByRole('button',{name:'Tổng quan học phần',exact:true}).click()
  await p.locator('.studio-course-overview').waitFor()
  await screenshot(p,'phase-c-overview-desktop.png')
  await p.setViewportSize({width:390,height:844});await screenshot(p,'phase-c-overview-mobile.png')
  assert.deepEqual(f.errors,[])
 } finally {await f.context.close()}
})

test('phase C: unchanged overview library and teacher documents desktop tablet mobile', {timeout:60000}, async()=>{
 const metrics=[]
 for(const role of ['student','teacher']) {
  const f=await workspace(role,false,{listOnly:true}),p=f.page
  try {
   const screens=role==='student'?['Tổng quan học phần','Giáo trình & tài liệu']:['Tổng quan học phần','Tài liệu']
   for(const name of screens) {
    await p.locator('.course-navigation').getByRole('button',{name,exact:true}).click()
    await p.waitForLoadState('networkidle')
    for(const width of [1440,768,390]) {
     await p.setViewportSize({width,height:1000})
     assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'No horizontal overflow')
     await p.mouse.move(width-1,0)
     await p.evaluate(()=>{if(document.activeElement instanceof HTMLElement)document.activeElement.blur()})
     await screenshot(p,`phase-c-${role}-${name==='Tổng quan học phần'?'overview':'library'}-${width}.png`)
     metrics.push({role,screen:name,width,heading:await p.locator('.learning-content h2').first().innerText()})
    }
    await p.setViewportSize({width:1280,height:900})
   }
   assert.deepEqual(f.errors,[])
  } finally {await f.context.close()}
 }
 if(process.env.UI_SCREENSHOT_DIR) await fs.writeFile(path.join(process.env.UI_SCREENSHOT_DIR,'visual-metrics.json'),JSON.stringify(metrics,null,2))
})

test('phase C: delayed editor chunk keeps workspace and failed chunk offers retry', {timeout:60000}, async()=>{
 let release, requested=false, fail=true
 const held=new Promise(resolve=>{release=resolve})
 const f=await workspace('teacher',false,{listOnly:true,onPage:async page=>{
  await page.route(/TeacherQuizEditor(?:-[^/]+\.js|\.tsx)/,async route=>{
   requested=true
   await held
   if(fail){fail=false;await route.abort('failed')}else await route.continue()
  })
 }}),p=f.page
 try {
  assert.equal(requested,false,'Editor is not downloaded for document list')
  await p.locator('.course-navigation').getByRole('button',{name:'Kỹ năng',exact:true}).click()
  await p.getByText('Đang tải màn hình…',{exact:true}).waitFor()
  assert.equal(await p.locator('.course-navigation').isVisible(),true)
  release()
  await p.getByRole('button',{name:'Thử tải lại màn hình',exact:true}).click()
  await p.getByLabel('Tên kỹ năng',{exact:true}).waitFor()
  assert.equal(await p.locator('.learning-shell').evaluate(el=>el.classList.contains('nav-collapsed')),false)
 } finally {release();await f.context.close()}
})

test('phase C: public login does not load workspace or teacher modules', {timeout:60000}, async()=>{
 const context=await browser.newContext(),p=await context.newPage(),scripts=[]
 try {
  p.on('request',r=>{if(r.resourceType()==='script')scripts.push(r.url())})
  await context.route('**/api/**',route=>route.fulfill({status:401,json:{error:{code:'AUTH_REQUIRED',message:'Vui lòng đăng nhập'}}}))
  await p.goto(origin+'/login',{waitUntil:'networkidle'})
  await p.getByRole('heading',{name:'Đăng nhập',exact:true}).waitFor()
  assert.equal(scripts.some(url=>/CourseDashboard|LearningWorkspace|TeacherQuizEditor|TeacherPages|LearnerPages/.test(url)),false)
  assert.equal(await p.getByLabel('Email',{exact:true}).count(),1)
  if(process.env.UI_SCREENSHOT_DIR) await fs.writeFile(path.join(process.env.UI_SCREENSHOT_DIR,'login-script-requests.json'),JSON.stringify(scripts.map(url=>new URL(url).pathname),null,2))
 } finally {await context.close()}
})

test('phase C: obsolete class report cannot overwrite the newly selected class', {timeout:60000}, async()=>{
 let releaseOld,markRequested
 const requestStarted=new Promise(resolve=>{markRequested=resolve})
 const oldResponse=new Promise(resolve=>{releaseOld=resolve})
 const f=await workspace('teacher',false,{listOnly:true,switchPracticeRun:true,onPage:async p=>{
  await p.route('**/api/v1/course-runs/*/report?*',async route=>{
   const old=route.request().url().includes('/run-fixture/')
   if(old){markRequested();await oldResponse}
   await route.fulfill({json:{items:[{enrollment_id:old?'old-enrollment':'other-enrollment',display_name:old?'Lớp cũ chưa được dùng':'Sinh viên lớp mới',student_email:'fixture@example.com',enrollment_status:'active',attempt_count:0,page_views:0,latest_results:[],learning_path:{revision:1,steps:[],topic_states:[]}}],total:1,limit:100,offset:0}}).catch(()=>{})
  })
 }}),p=f.page
 try {
  await p.getByRole('button',{name:'Báo cáo',exact:true}).click()
  await p.getByRole('combobox',{name:'Lớp học',exact:true}).selectOption('run-fixture')
  await p.getByText('Đang tải kết quả lớp…',{exact:true}).waitFor()
  await requestStarted
  await p.getByRole('combobox',{name:'Lớp học',exact:true}).selectOption('run-other')
  await p.getByText('Sinh viên lớp mới',{exact:true}).waitFor()
  releaseOld()
  await p.waitForLoadState('networkidle')
  assert.equal(await p.getByText('Lớp cũ chưa được dùng',{exact:true}).count(),0)
  assert.equal(await p.getByText('Sinh viên lớp mới',{exact:true}).isVisible(),true)
  assert.deepEqual(f.errors,[])
 } finally {releaseOld();await f.context.close()}
})


test('security SHAP: top three real factors use natural language and point units on desktop/mobile', {timeout:60000}, async()=>{
 const prediction={status:'ok',risk_score:.45,threshold_exceeded:true,data_origin:'real',explanation:{base_value:.3,contributions:[
  {feature:'active_days',value:4,contribution:-.1},
  {feature:'assessment_count',value:2,contribution:.01},
  {feature:'material_interactions',value:12,contribution:.04},
  {feature:'mean_assessment_score',value:35,contribution:.2},
 ]}}
 const f=await workspace('student',false,{savedForecast:prediction}),p=f.page
 try{
  const panel=p.locator('.risk-panel')
  await panel.locator('.forecast-explanation-summary').waitFor()
  assert.match(await panel.locator('.forecast-explanation-summary').innerText(),/35 trên 100/)
  await panel.getByText('Vì sao có dự báo này?',{exact:true}).waitFor()
  assert.equal(await panel.locator('.forecast-explanation li').count(),3)
  const text=await panel.innerText()
  assert.match(text,/↑ Tăng 20 điểm/);assert.match(text,/↓ Giảm 10 điểm/)
  assert.doesNotMatch(text,/assessment_count|mean_assessment_score|internal_fixture|20%|10%/)
  assert.match(text,/không chứng minh nguyên nhân/)
  await panel.locator('.forecast-explanation').scrollIntoViewIfNeeded()
  await screenshot(p,'shap-desktop.png')
  await p.setViewportSize({width:390,height:844})
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await panel.locator('.forecast-explanation').scrollIntoViewIfNeeded()
  await screenshot(p,'shap-mobile.png')
  assert.deepEqual(f.errors,[])
 }finally{await f.context.close()}
})

test('security upload: scan failure keeps PDF form and retries the same selected file', {timeout:60000}, async()=>{
 let calls=0
 const f=await workspace('teacher',false,{onPage:async p=>{
  await p.route('**/api/v1/documents/*/file',async route=>{
   calls++
   if(calls===1) await route.fulfill({status:503,json:{error:{code:'UPLOAD_SCAN_UNAVAILABLE',message:'Chưa kiểm tra được mã độc cho tệp.'}}})
   else await route.fallback()
  })
 }}),p=f.page
 try{
  await p.getByRole('button',{name:'Chỉnh sửa thông tin',exact:true}).click()
  await p.getByLabel('Thay file PDF — xóa file cũ',{exact:true}).check()
  await p.getByLabel('PDF thay thế',{exact:true}).setInputFiles({name:'replacement.pdf',mimeType:'application/pdf',buffer:fixturePdf()})
  await p.getByRole('button',{name:'Lưu thông tin',exact:true}).click()
  await p.getByText('Chưa kiểm tra được mã độc cho tệp.',{exact:true}).waitFor()
  assert.equal(await p.getByLabel('Tên tài liệu',{exact:true}).inputValue(),'PDF regression fixture')
  assert.equal(await p.getByLabel('PDF thay thế',{exact:true}).evaluate(el=>el.files.length),1)
  await p.getByRole('button',{name:'Lưu thông tin',exact:true}).click()
  await p.getByText('Đã thay PDF và xóa file cũ. Kiểm tra, gắn vào chủ đề và công bố lại tài liệu.',{exact:true}).waitFor()
  assert.equal(calls,2)
 }finally{await f.context.close()}
})


test('security upload: blocked Excel is an error and cannot create questions or drafts', {timeout:60000}, async()=>{
 const f=await workspace('teacher',false,{onPage:async p=>{
  await p.route('**/api/v1/courses/*/question-import',route=>route.fulfill({status:422,json:{error:{code:'UPLOAD_MALWARE_DETECTED',message:'Tệp bị chặn vì phát hiện mã độc.'}}}))
 }}),p=f.page
 try{
  await p.getByRole('button',{name:'Chủ đề',exact:true}).click()
  await p.getByRole('button',{name:'Quản lý chủ đề',exact:true}).click()
  await p.getByRole('button',{name:'Biên soạn quiz',exact:true}).click()
  await p.getByLabel('Chọn hoặc đổi tệp câu hỏi',{exact:true}).setInputFiles({name:'fixture.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('fixture only')})
  const error=p.getByRole('alert').filter({hasText:'Tệp bị chặn vì phát hiện mã độc.'})
  await error.waitFor()
  assert.ok(await error.evaluate(el=>el.classList.contains('notice-error')))
  await p.locator('.quiz-import-card .scan-blocked').waitFor()
  assert.equal(await p.locator('.scan-clean').count(),0)
  assert.equal(f.questions.length,0);assert.equal(f.quizzes.length,0)
  assert.equal(await p.getByRole('button',{name:'Nhập và tạo quiz chủ đề',exact:true}).count(),0)
 }finally{await f.context.close()}
})


test('upload layout: new document clears old notice and preserves fields across responsive layouts', {timeout:60000}, async()=>{
 const f=await workspace('teacher',false,{listOnly:true}),p=f.page
 try {
  p.once('dialog',d=>d.accept())
  await p.getByRole('button',{name:'Xóa tài liệu',exact:true}).click()
  await p.getByText('Đã xóa vĩnh viễn tài liệu và các file PDF.',{exact:true}).waitFor()
  await p.getByRole('button',{name:'Thêm tài liệu',exact:true}).click()
  const form=p.locator('.document-upload-form')
  await form.waitFor()
  const sections=await form.locator('.upload-section').all()
  assert.ok(Math.abs((await sections[0].boundingBox()).x-(await sections[1].boundingBox()).x)<2, 'Form sections share the full-width column')
  assert.equal(await p.getByText('Đã xóa vĩnh viễn tài liệu và các file PDF.',{exact:true}).count(),0)
  await p.getByLabel('Mã tài liệu',{exact:true}).fill('CH02')
  await p.getByLabel('Tên tài liệu',{exact:true}).fill('Tài liệu mới')
  await form.locator('input[type=file]').setInputFiles({name:'lesson.pdf',mimeType:'application/pdf',buffer:fixturePdf()})
  await p.getByLabel('Gắn vào chủ đề sau khi công bố',{exact:true}).selectOption('topic-fixture')
  await p.getByLabel('Từ trang',{exact:true}).fill('2')
  assert.equal(await form.locator('.upload-help').getAttribute('open'),null)
  assert.equal(await p.getByRole('button',{name:'Lưu nháp và xem trước',exact:true}).isEnabled(),true)
  await form.scrollIntoViewIfNeeded()
  await screenshot(p,'add-document-desktop.png')
  for(const width of [768,390,360]) {
   await p.setViewportSize({width,height:900})
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth), `No overflow at ${width}px`)
   assert.equal(await p.getByLabel('Tên tài liệu',{exact:true}).inputValue(),'Tài liệu mới')
   assert.equal(await form.locator('input[type=file]').evaluate(el=>el.files.length),1)
  }
  await form.scrollIntoViewIfNeeded()
  await screenshot(p,'add-document-mobile.png')
  assert.deepEqual(f.errors,[])
 }finally{await f.context.close()}
})


for(const failure of [null,'UPLOAD_SCAN_UNAVAILABLE','UPLOAD_MALWARE_DETECTED']) {
 test(`scan status PDF: ${failure || 'success'} persists and clears for a new upload`,{timeout:60000},async()=>{
  let calls=0,release,uploaded=false
  const result={id:"document-uploaded",code:"CH02",title:"Tài liệu kiểm thử",status:"draft",document_type:"lecture",show_in_learning:true,versions:[{id:"version-uploaded",version:1,page_count:2,status:"ready"}]}
  const gate=new Promise(resolve=>{release=resolve})
  const f=await workspace('teacher',false,{listOnly:true,onPage:async p=>{
   await p.route('**/api/v1/courses/*/documents*',async route=>{
    if(route.request().method()!=='POST'){
     if(uploaded)return route.fulfill({json:{items:[result],total:1,limit:100,offset:0}})
     return route.fallback()
    }
    calls++
    if(calls===1)await gate
    if(calls===1 && failure)return route.fulfill({status:failure==='UPLOAD_MALWARE_DETECTED'?422:503,json:{error:{code:failure,message:'Tệp fixture chưa được chấp nhận.'}}})
    uploaded=true
    await route.fulfill({status:201,json:result})
   })
  }}),p=f.page
  try{
   await p.getByRole('button',{name:'Thêm tài liệu',exact:true}).click()
   await p.getByLabel('Mã tài liệu',{exact:true}).fill('CH02')
   await p.getByLabel('Tên tài liệu',{exact:true}).fill('Tài liệu kiểm thử')
   const input=p.locator('.document-upload-form input[type=file]')
   await input.setInputFiles({name:'scan-lesson.pdf',mimeType:'application/pdf',buffer:fixturePdf()})
   assert.equal(await p.locator('.upload-scan-status').count(),0)
   await p.getByLabel('Mã tài liệu',{exact:true}).fill('bad code')
   await p.getByRole('button',{name:'Lưu nháp và xem trước',exact:true}).click()
   assert.equal(calls,0,'Invalid code cannot submit')
   await p.getByLabel('Mã tài liệu',{exact:true}).fill('CH02')
   await p.getByRole('button',{name:'Lưu nháp và xem trước',exact:true}).click()
   await p.locator('.scan-checking').waitFor()
   assert.equal(await p.locator('.scan-clean').count(),0)
   release()
   if(failure){
    await p.locator(failure==='UPLOAD_MALWARE_DETECTED'?'.scan-blocked':'.scan-unconfirmed').waitFor()
    assert.equal(await p.locator('.scan-clean').count(),0)
    assert.equal(await input.evaluate(el=>el.files.length),1)
    await p.getByRole('button',{name:'Lưu nháp và xem trước',exact:true}).click()
   }
   await p.locator('.scan-clean').getByText('Không phát hiện mã độc',{exact:true}).waitFor()
   await p.getByRole('button',{name:'Chỉnh sửa thông tin',exact:true}).waitFor()
   assert.match(await p.locator('.scan-clean').innerText(),/scan-lesson.pdf/)
   assert.equal(calls,failure?2:1)
   await screenshot(p,`scan-pdf-${failure || 'success'}-desktop.png`)
   await p.setViewportSize({width:390,height:844})
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
   await p.locator('.scan-clean').scrollIntoViewIfNeeded()
   await screenshot(p,'scan-pdf-mobile.png')
   await p.getByRole('button',{name:'Về danh sách',exact:true}).click()
   await p.getByRole('button',{name:'Thêm tài liệu',exact:true}).click()
   assert.equal(await p.locator('.upload-scan-status').count(),0)
   const expected=failure==='UPLOAD_MALWARE_DETECTED'?'422 (Unprocessable Entity)':'503 (Service Unavailable)'
   assert.deepEqual(f.errors.filter(e=>!failure || e!==`Failed to load resource: the server responded with a status of ${expected}`),[])
  }finally{release();await f.context.close()}
 })
}

test('scan status Excel: pending then persistent clean, unknown error never shows clean',{timeout:60000},async()=>{
 let release,mode='pending'
 const gate=new Promise(resolve=>{release=resolve})
 const f=await workspace('teacher',false,{onPage:async p=>{
  await p.route('**/api/v1/courses/*/question-import',async route=>{
   if(mode==='pending'){await gate;mode='clean';return route.fulfill({json:{rows:[],saved_by_topic:{}}})}
   return route.fulfill({status:503,json:{error:{code:'UPLOAD_SCAN_UNAVAILABLE',message:'Chưa kiểm tra được mã độc cho tệp.'}}})
  })
 }}),p=f.page
 try{
  await p.getByRole('button',{name:'Chủ đề',exact:true}).click()
  await p.getByRole('button',{name:'Quản lý chủ đề',exact:true}).click()
  await p.getByRole('button',{name:'Biên soạn quiz',exact:true}).click()
  const input=p.getByLabel('Chọn hoặc đổi tệp câu hỏi',{exact:true})
  const upload=name=>input.setInputFiles({name,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('mock response; not a real Excel file')})
  await upload('questions.xlsx')
  await p.locator('.scan-checking').waitFor()
  assert.equal(await p.locator('.scan-clean').count(),0)
  release()
  await p.locator('.scan-clean').waitFor()
  assert.match(await p.locator('.scan-clean').innerText(),/questions.xlsx/)
  await p.getByText('Định dạng và yêu cầu tệp',{exact:true}).click()
  assert.equal(await p.locator('.scan-clean').isVisible(),true)
  await p.locator('.scan-clean').scrollIntoViewIfNeeded()
  await screenshot(p,'scan-excel-desktop.png')
  await p.setViewportSize({width:390,height:844})
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await p.locator('.scan-clean').scrollIntoViewIfNeeded()
  await screenshot(p,'scan-excel-mobile.png')
  await upload('next.xlsx')
  await p.locator('.scan-unconfirmed').waitFor()
  assert.match(await p.locator('.scan-unconfirmed').innerText(),/next.xlsx/)
  assert.equal(await p.locator('.scan-clean').count(),0)
  assert.equal(await p.locator('.scan-checking').count(),0)
  assert.deepEqual(f.errors.filter(e=>e!=='Failed to load resource: the server responded with a status of 503 (Service Unavailable)'),[])
 }finally{release();await f.context.close()}
})


test('document UI: direct delete, compact source details and action hierarchy desktop/mobile',{timeout:60000},async()=>{
 const f=await workspace('teacher',false,{onPage:async p=>{
  await p.route('**/api/v1/document-versions/*/rag',route=>route.fulfill({json:{enabled:true,legacy:false,status:'needs_review',document_status:'published',usable_pages:2,total_pages:3,counts:{automatic:2,checked:0,needs_review:1,excluded:0},progress:{extracted_pages:3,selected_pages:3,chunked_pages:3,embedded_chunks:2,eligible_chunks:2}}}))
 }}),p=f.page
 try{
  const detail=p.locator('.workspace-document-detail:visible')
  await detail.getByText('Có trang cần kiểm tra',{exact:false}).waitFor()
  assert.equal(await detail.getByText('Thao tác tài liệu',{exact:true}).count(),0)
  const del=detail.getByRole('button',{name:'Xóa tài liệu',exact:true})
  assert.equal(await del.isVisible(),true)
  assert.equal(await detail.locator('.rag-processing-details').getAttribute('open'),null)
  assert.equal(await detail.getByText('Chi tiết xử lý nguồn',{exact:true}).isVisible(),true)
  assert.equal(await detail.locator('.rag-progress').isVisible(),false)
  await detail.getByText('Chi tiết xử lý nguồn',{exact:true}).click()
  assert.equal(await detail.locator('.rag-progress').isVisible(),true)
  await detail.getByText('Chi tiết xử lý nguồn',{exact:true}).click()
  const main=detail.getByRole('button',{name:'Xem PDF',exact:true})
  assert.equal(await main.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(20, 45, 78)')
  assert.ok((await detail.locator('.document-version-picker').boundingBox()).width<=310)
  await del.focus()
  await p.keyboard.press('Shift+Tab')
  await p.keyboard.press('Tab')
  assert.equal(await del.evaluate(el=>el===document.activeElement),true)
  assert.equal(await del.evaluate(el=>getComputedStyle(el).outlineStyle),'solid')
  await detail.scrollIntoViewIfNeeded()
  await screenshot(p,'document-detail-desktop.png')
  for(const width of [768,390,360]){
   await p.setViewportSize({width,height:900})
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`No overflow ${width}`)
   assert.ok((await del.boundingBox()).height>=44)
  }
  await del.scrollIntoViewIfNeeded()
  await screenshot(p,'document-detail-mobile.png')
  assert.deepEqual(f.errors,[])
 }finally{await f.context.close()}
})

test('quiz agenda separates older scores from the current deadline and attempt', async () => {
  const f = await workspace('student',false,{
    savedForecast:{status:'not_ready', risk_score:null},
    savedResults:[{topic_id:'topic-fixture',quiz_version_id:'previous',id:'old',status:'completed',score_percent:99,passed_for_attempt_version:true}],
    schedule:[{quiz_version_id:'quiz-fixture',current:true,status:'overdue',due_at:'2026-10-12T16:59:00Z'}],
  })
  try {
    const p=f.page
    await p.getByRole('button',{name:'Nội dung học phần',exact:true}).click()
    const agenda=p.locator('.study-agenda')
    await agenda.getByText('Quá hạn chưa nộp',{exact:true}).waitFor({timeout:5000})
    assert.doesNotMatch(await agenda.innerText(),/99%|Đã đạt quiz/)
    assert.equal(await agenda.getByText('Xem kết quả bản cũ').count(),1)
    await p.setViewportSize({width:390,height:844})
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await screenshot(p,'quiz-agenda-mobile.png')
    await agenda.getByText('Mở quiz bản mới').click()
    await p.getByRole('button',{name:'Bắt đầu làm',exact:true}).waitFor({timeout:5000})
    assert.equal(f.requests.filter(r=>r.method==='POST' && r.path.endsWith('/attempts')).length,0)
  } finally {await f.context.close()}
})

test('responsive quiz and persistent header across course and catalog', {timeout:60000}, async()=>{
  const f=await workspace('student',false,{quizSize:34}),p=f.page
  try {
    await p.getByRole('button',{name:'Làm quiz',exact:true}).click()
    await p.getByRole('button',{name:'Bắt đầu làm',exact:true}).click()
    const grid=p.locator('.quiz-question-grid')
    await grid.waitFor()
    for (const width of [1920,1280,768,390]) {
      await p.setViewportSize({width,height:900})
      await p.waitForTimeout(250)
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+width)
      assert.ok(await p.locator('.site-header .sidebar-profile').isVisible())
      if(width>1100) {
        assert.ok(await p.locator('.studio-global-navigation').isVisible())
        const box=await p.locator('.workspace-quiz-screen').boundingBox()
        assert.ok(box.width>width*.68, JSON.stringify(box))
        assert.ok(await grid.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length>=5))
      }
      assert.equal(await p.locator('.ai-chat-launcher').evaluate(el=>getComputedStyle(el).position),'static')
      if(process.env.STUDYHUB_CHECK_UI) await p.screenshot({path:'../.local/quiz-'+width+'.png',fullPage:true})
    }
    await grid.getByRole('button',{name:/^Câu 34 /}).click()
    await p.getByText('Câu 34 / 34',{exact:true}).waitFor()
    await p.getByRole('button',{name:'Mở điều hướng',exact:true}).click()
    await p.locator('.university-drawer').getByRole('link',{name:'Khám phá',exact:true}).click()
    await p.waitForURL('**/courses')
    await p.setViewportSize({width:1440,height:900})
    await p.locator('.studio-global-navigation').waitFor()
    assert.equal(await p.locator('.course-navigation,.university-sidebar').count(),0)
    assert.equal(await p.locator('.site-header').count(),1)
    await p.getByText('Chưa có học phần phù hợp',{exact:true}).waitFor()
    assert.equal(await p.locator('.site-filter-toggle').isVisible(),false)
    assert.ok(await p.locator('#catalog-filters').isVisible())
    if(process.env.STUDYHUB_CHECK_UI) await p.screenshot({path:'../.local/catalog-check.png'})
    await p.setViewportSize({width:390,height:900})
    await p.locator('.site-filter-toggle').click()
    assert.ok(await p.locator('#catalog-filters').isVisible())
    assert.deepEqual(f.errors,[])
  } finally { await f.context.close() }
})
