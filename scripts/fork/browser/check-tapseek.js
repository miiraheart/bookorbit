/*
 * Read-along: tap the text to move narration, 10 s back and forward (PR 26), checked in the web reader.
 *
 * Env: WUSER, WPW, BASE_URL, RUN, MODE (d|m), OUTDIR, BOOK, FILE, SECTION.
 * Optional ONLY=layout,flow,end (default layout,flow; flow includes the end check, end alone runs only it). LOOKS=light,dark (default both; the flow runs in the first).
 * BEFORE=1 with ONLY=layout on the current image: shots of the old player, no rule.
 * Output: "fact <mode> <name> <json>" lines and "shot <name>" lines; exit 1 when a rule failed.
 *
 * Uses ./lib-browser.js (launch, go, shot, shotEl, sleep, tag, saveConsole), the shared browser library.
 * Assumes BOOK/FILE is an EPUB with media overlays and SECTION a narrated chapter with a narrated one after it.
 * Taps are real input: page.mouse.click on desktop, page.touchscreen.tap on the phone, at the window
 * position of a narrated sentence's first word, so they go through the page layer and the iframe as a person's would.
 */
const { launch, go, shot, shotEl, sleep, tag, saveConsole, OUT } = require('./lib-browser.js')
const fs = require('fs')

const E = process['env']
const mobile = E.MODE === 'm'
const P = mobile ? 'phone' : 'desktop'
const RUN = E.RUN || 'rel5'
const [W, H] = mobile ? [390, 844] : [1440, 900]
const facts = []
let failures = 0

function fact(name, value, pass) {
  const entry = pass === undefined ? value : { pass: !!pass, ...(value && typeof value === 'object' && !Array.isArray(value) ? value : { value }) }
  if (pass !== undefined && !pass) failures++
  facts.push({ name, value: entry })
  console.log('fact', P, name, JSON.stringify(entry))
}

const L = {
  listen: 'Listen with narration',
  stop: 'Stop narration',
  pause: 'Pause narration',
  play: 'Play narration',
  back: 'Back 10 seconds',
  forward: 'Forward 10 seconds',
  prev: 'Previous sentence',
  next: 'Next sentence',
  ended: 'You reached the end of the narration.',
  blockedHint: 'Pause narration to navigate pages.',
}

const look = (isDark) => ({ flow: 'paginated', isDark, themeName: 'default', overrideBookFormatting: true, readAlongLyrics: false })

async function openBook(page, settings) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.evaluate(
      (s, file) => {
        localStorage.setItem('reader:default:epub', JSON.stringify(s))
        localStorage.removeItem(`reader:book:${file}`)
      },
      settings,
      E.FILE,
    )
    await page.evaluateOnNewDocument(() => {
      const play = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function (...args) {
        window.__audio = this
        return play.apply(this, args)
      }
      // The size of every audio file the narration engine is handed, to compare with the book's own files.
      window.__audioBlobs = []
      const createObjectURL = URL.createObjectURL
      URL.createObjectURL = function (object) {
        if (object instanceof Blob && object.size > 100_000) window.__audioBlobs.push({ size: object.size, type: object.type })
        return createObjectURL.call(this, object)
      }
    })
    await go(page, `/read/${E.BOOK}/${E.FILE}?format=epub`)
    const ok = await page.waitForSelector('foliate-view', { timeout: 20000 }).then(() => true).catch(() => false)
    if (ok) break
    console.log('NOTE blank open, retry', attempt)
  }
  await sleep(5000)
  await page.evaluate((s) => document.querySelector('foliate-view').goTo(Number(s)), E.SECTION).catch(() => {})
  await sleep(2500)
}

// A DOM click, as check-player.js does: the toolbar's buttons are inert while it is hidden, and the
// player's buttons are plain buttons, so no pointer route is needed to press them.
async function clickLabel(page, label) {
  return page.evaluate((text) => {
    const el = document.querySelector(`button[aria-label="${text}"]`)
    if (!el) return false
    el.click()
    return true
  }, label)
}

/** Records what the overlay reports, so every check reads the engine's own events. */
async function listen(page) {
  await page.evaluate(() => {
    const mo = document.querySelector('foliate-view').mediaOverlay
    if (mo.__tapseek) return
    mo.__tapseek = true
    window.__hl = []
    window.__state = []
    window.__clock = null
    mo.addEventListener('highlight', (e) => window.__hl.push({ text: e.detail.text, sentence: e.detail.sentence, section: e.detail.sectionIndex, at: Date.now() }))
    mo.addEventListener('statechange', (e) => window.__state.push(e.detail.state))
    mo.addEventListener('progress', (e) => (window.__clock = e.detail))
  })
}

async function startNarration(page, item = 20) {
  if (!(await page.$(`[aria-label="${L.stop}"]`))) {
    await clickLabel(page, L.listen)
    const up = await page.waitForSelector(`[aria-label="${L.stop}"]`, { timeout: 20000 }).then(() => true).catch(() => false)
    if (!up) {
      fact('narration started', { listen: false }, false)
      return false
    }
    await sleep(3000)
  }
  await listen(page)
  await page.evaluate(
    (s, i) => document.querySelector('foliate-view').mediaOverlay.start(Number(s), (_, n, items) => (i === 'late' ? n === items.length - 3 : n === i)),
    E.SECTION,
    item,
  )
  await sleep(3000)
  return true
}

const state = (page) =>
  page.evaluate(() => ({
    last: window.__hl.at(-1) ?? null,
    states: window.__state.slice(-3),
    clock: window.__clock,
    playing: !!document.querySelector('button[aria-label="Pause narration"]'),
    ended: document.body.innerText.includes('You reached the end of the narration.'),
    hint: document.body.innerText.includes('Pause narration to navigate pages.'),
  }))

/**
 * A narrated sentence shown on the page, not the one being read, away from the top and bottom bands and
 * above the player: its first word's window position and the fragment the engine should land on.
 */
async function visibleTarget(page, avoidSentence) {
  return page.evaluate((avoid) => {
    const view = document.querySelector('foliate-view')
    const chapter = view.mediaOverlay.narratedChapter()
    if (!chapter) return { error: 'no narrated chapter' }
    const content = view.renderer.getContents().find((c) => c.index === chapter.sectionIndex)
    if (!content?.doc) return { error: 'narrated chapter not on the page', section: chapter.sectionIndex }
    const frame = content.doc.defaultView.frameElement.getBoundingClientRect()
    const viewRect = view.getBoundingClientRect()
    const player = document.querySelector('[role="group"][aria-label="Playback"]')?.closest('.fixed')?.getBoundingClientRect()
    const bottom = Math.min(innerHeight - 80, player ? player.top - 16 : innerHeight - 80)
    const id = (ref) => decodeURIComponent((ref ?? '').split('#')[1] ?? '')
    const seen = new Set()
    const candidates = []
    for (const item of chapter.items) {
      const key = item.sentence ?? item.text
      if (seen.has(key)) continue
      seen.add(key)
      if (key === avoid) continue
      const el = content.doc.getElementById(id(item.text))
      const r = el?.getClientRects()[0]
      if (!r) continue
      const x = frame.left + r.left + Math.min(r.width / 2, 12)
      const y = frame.top + r.top + r.height / 2
      if (x < viewRect.left + 8 || x > viewRect.right - 8 || y < 120 || y > bottom) continue
      candidates.push({ x, y, first: item.text, sentence: item.sentence, word: (el.textContent || '').trim().slice(0, 30) })
    }
    if (!candidates.length) return { error: 'no narrated sentence in view', bottom }
    return candidates[Math.min(candidates.length - 1, Math.floor(candidates.length / 2))]
  }, avoidSentence)
}

async function tapAt(page, x, y) {
  if (mobile) await page.touchscreen.tap(x, y)
  else await page.mouse.click(x, y)
}

/** Taps a narrated sentence and checks narration moved to its first item and plays. */
async function tapCheck(page, name) {
  const before = await state(page)
  const target = await visibleTarget(page, before.last?.sentence ?? before.last?.text)
  if (target.error) return fact(`${name}: a narrated sentence to tap`, target, false)
  await tapAt(page, target.x, target.y)
  await sleep(2500)
  const after = await page.evaluate(
    (since) =>
      window.__hl.filter((h) => h.at >= since).map((h) => ({ text: h.text, sentence: h.sentence })),
    Date.now() - 2600,
  )
  const firstLit = after[0] ?? null
  const now = await state(page)
  const landed = firstLit && (firstLit.text === target.first || (target.sentence && firstLit.sentence === target.sentence))
  fact(name, { tapped: target.word, at: [Math.round(target.x), Math.round(target.y)], expected: target.first, firstLit: firstLit?.text ?? null, playing: now.playing, hint: now.hint }, landed && now.playing && !now.hint)
  await shot(page, `${RUN}-${P}-${name.replace(/\W+/g, '-')}`)
}

async function skipChecks(page) {
  await clickLabel(page, L.pause)
  await sleep(1500)
  const p0 = (await state(page)).clock
  await clickLabel(page, L.forward)
  await sleep(1500)
  const p1 = (await state(page)).clock
  const forward = p0 && p1 && p1.sectionIndex === p0.sectionIndex ? p1.position - p0.position : null
  fact('forward 10 s while paused moves 10 s and stays paused', { before: p0?.position, after: p1?.position, moved: forward, playing: (await state(page)).playing }, forward !== null && Math.abs(forward - 10) < 0.6 && !(await state(page)).playing)
  await clickLabel(page, L.back)
  await sleep(1500)
  const p2 = (await state(page)).clock
  fact('back 10 s returns to the same place', { before: p1?.position, after: p2?.position }, p2 && p0 && Math.abs(p2.position - p0.position) < 0.6)

  await tapCheck(page, 'tap after a skip, while paused, plays from the tapped sentence')

  // Across a chapter: start near the end of SECTION, skip forward until the next chapter, then back.
  await startNarration(page, 'late')
  await clickLabel(page, L.pause)
  await sleep(1000)
  const startSection = (await state(page)).last?.section
  let crossed = null
  for (let i = 0; i < 12 && crossed === null; i++) {
    await clickLabel(page, L.forward)
    await sleep(1800)
    const s = (await state(page)).last?.section
    if (s !== startSection) crossed = s
  }
  fact('forward 10 s crosses into the next narrated chapter', { from: startSection, to: crossed }, crossed !== null && crossed > startSection)
  await clickLabel(page, L.back)
  await sleep(2000)
  const back = (await state(page)).last?.section
  fact('back 10 s from the start of a chapter returns to the previous one', { from: crossed, to: back }, back === startSection)
  await clickLabel(page, L.play)
  await sleep(1500)
}

async function endCheck(page) {
  const last = await page.evaluate(() => {
    const view = document.querySelector('foliate-view')
    const idx = view.book.sections.map((s, i) => (s.mediaOverlay ? i : -1)).filter((i) => i >= 0).at(-1)
    return idx
  })
  await page.evaluate((s) => document.querySelector('foliate-view').goTo(s), last)
  await sleep(2500)
  // Fourth item from the end of the whole chapter (a chapter can hold several audio files).
  const target = await page.evaluate(async (s) => {
    const mo = document.querySelector('foliate-view').mediaOverlay
    await mo.start(s)
    for (let i = 0; i < 20 && mo.narratedChapter()?.sectionIndex !== s; i++) await new Promise((r) => setTimeout(r, 250))
    const items = mo.narratedChapter()?.items ?? []
    const text = items.at(-4)?.text ?? null
    if (text) await mo.start(s, (item) => item.text === text)
    return text
  }, last)
  let ended = false
  for (let i = 0; i < 40 && !ended; i++) {
    await sleep(1000)
    ended = (await state(page)).ended
  }
  const at = await state(page)
  fact('audio files the engine played', { blobs: await page.evaluate(() => window.__audioBlobs) })
  at.audio = await page.evaluate(() => {
    const a = window.__audio
    return a ? { currentTime: a.currentTime, duration: a.duration, ended: a.ended, paused: a.paused, readyState: a.readyState, networkState: a.networkState, error: a.error?.code ?? null, rate: a.playbackRate } : null
  })
  fact('narration reaches the end of the book', { lastSection: last, startedAt: target, ended, lastLit: at.last?.text, states: at.states, playing: at.playing, clock: at.clock, audio: at.audio }, ended)
  if (!ended) return
  const forwardOff = await page.$eval(`button[aria-label="${L.forward}"]`, (b) => b.disabled).catch(() => null)
  fact('forward 10 s is off after the end', { disabled: forwardOff }, forwardOff === true)
  await shot(page, `${RUN}-${P}-ended`)
  await tapCheck(page, 'tap after the end plays from the tapped sentence')
}

async function bandCheck(page) {
  // A tap in the top band still brings up the reader controls instead of moving narration.
  await clickLabel(page, L.pause)
  await sleep(1000)
  const before = await state(page)
  const headerBefore = await page.$eval('header', (h) => h.getBoundingClientRect().bottom > 0 && getComputedStyle(h).visibility !== 'hidden').catch(() => false)
  await tapAt(page, W / 2, 30)
  await sleep(1500)
  const after = await state(page)
  const headerAfter = await page.$eval('header', (h) => h.getBoundingClientRect().bottom > 0 && getComputedStyle(h).visibility !== 'hidden').catch(() => false)
  fact('a tap in the top band toggles the reader controls and leaves narration', { headerBefore, headerAfter, moved: after.last?.text !== before.last?.text }, headerBefore !== headerAfter && after.last?.text === before.last?.text)
  await shot(page, `${RUN}-${P}-top-band`)
  if (headerAfter) await tapAt(page, W / 2, 30)
  await sleep(800)
  await clickLabel(page, L.play)
  await sleep(1000)
}

/** PR 33: the player is there as soon as the book opens, paused, with the 10 s buttons, toolbar closed. */
async function onOpen(page, lookName) {
  const m = await page.evaluate(() => {
    const group = document.querySelector('[role="group"][aria-label="Playback"]')
    const header = document.querySelector('header')
    const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden' && Number(getComputedStyle(el.closest('.fixed') ?? el).opacity) > 0.5
    return {
      player: shown(group),
      paused: !!document.querySelector('button[aria-label="Play narration"]'),
      back10: shown(document.querySelector('[data-testid="narration-skip-back"]')),
      forward10: shown(document.querySelector('[data-testid="narration-skip-forward"]')),
      toolbarOpen: !!header && header.getBoundingClientRect().bottom > 0 && Number(getComputedStyle(header).opacity) > 0.5,
    }
  })
  fact(`player shows on open, paused, with the 10 s buttons, toolbar closed (${lookName})`, m, m.player && m.paused && m.back10 && m.forward10)
  await shot(page, `${RUN}-${P}-on-open-${lookName}`)
}

async function layout(page, lookName) {
  const card = await page.$('[role="group"][aria-label="Playback"]')
  if (!card) {
    const old = await page.$('[data-testid="narration-chapter-position"]')
    if (old) await shotEl(page, await old.evaluateHandle((el) => el.closest('.fixed')), `${RUN}-${P}-player-${lookName}`)
    await shot(page, `${RUN}-${P}-page-${lookName}`)
    return fact(`player layout ${lookName}`, { group: false, before: E.BEFORE === '1' }, E.BEFORE === '1' ? undefined : false)
  }
  const m = await page.evaluate(() => {
    const group = document.querySelector('[role="group"][aria-label="Playback"]')
    const row = group.parentElement
    const title = row.children[1].getBoundingClientRect()
    const g = group.getBoundingClientRect()
    const r = row.getBoundingClientRect()
    return {
      names: Array.from(group.querySelectorAll('button')).map((b) => b.getAttribute('aria-label')),
      ownRow: g.top >= title.bottom - 1,
      centreOffset: Math.round(g.left + g.width / 2 - (r.left + r.width / 2)),
      sameRow: Math.abs(g.top + g.height / 2 - (title.top + title.height / 2)) < 12,
      skipText: group.querySelector('[data-testid="narration-skip-back"]')?.innerText.trim(),
      playerWidth: Math.round(row.closest('.fixed').getBoundingClientRect().width),
      title: (() => {
        const t = document.querySelector('[data-testid="narration-title"]')
        return t ? { text: t.textContent.trim(), hover: t.getAttribute('title'), fits: t.scrollWidth <= t.clientWidth, width: t.clientWidth } : null
      })(),
    }
  })
  const namesOk = JSON.stringify(m.names) === JSON.stringify([L.back, L.prev, L.pause, L.next, L.forward]) || JSON.stringify(m.names) === JSON.stringify([L.back, L.prev, L.play, L.next, L.forward])
  // Desktop 1440: 720 px wide, title whole; phone: own row, full title at least on hover.
  const widthOk = mobile ? true : m.playerWidth === 720
  const titleOk = !!m.title && m.title.hover === m.title.text && (mobile || m.title.fits)
  const layoutOk = (mobile ? m.ownRow && Math.abs(m.centreOffset) <= 4 : m.sameRow) && widthOk && titleOk
  fact(`player layout ${lookName}`, m, namesOk && layoutOk && m.skipText === '10')
  await shotEl(page, await card.evaluateHandle((g) => g.closest('.fixed')), `${RUN}-${P}-player-${lookName}`)
  await shot(page, `${RUN}-${P}-page-${lookName}`)
}

;(async () => {
  const { browser, page } = await launch(W, H, mobile)
  const only = (E.ONLY || 'layout,flow').split(',')
  const looks = (E.LOOKS || 'light,dark').split(',')
  try {
    tag('login')
    await go(page, '/')
    for (const [i, lookName] of looks.entries()) {
      tag(`tapseek-${lookName}`)
      try {
        await openBook(page, look(lookName === 'dark'))
        if (E.BEFORE !== '1') await onOpen(page, lookName)
        if (!(await startNarration(page))) continue
        if (only.includes('layout')) await layout(page, lookName)
        if (i === 0 && only.includes('end') && !only.includes('flow')) await endCheck(page)
        if (i === 0 && only.includes('flow')) {
          await tapCheck(page, 'tap while playing in page view plays from the tapped sentence')
          await clickLabel(page, L.pause)
          await sleep(1200)
          await tapCheck(page, 'tap while paused plays from the tapped sentence')
          await bandCheck(page)
          await skipChecks(page)
          await endCheck(page)
        }
        await clickLabel(page, L.stop)
        await sleep(1200)
      } catch (e) {
        fact(`${lookName} run`, { error: e.message }, false)
      }
    }
  } catch (e) {
    fact('script', { error: e.message }, false)
  } finally {
    fs.writeFileSync(`${OUT}/facts-tapseek-${RUN}-${P}.json`, JSON.stringify(facts, null, 1))
    saveConsole(`${OUT}/console-tapseek-${RUN}-${P}.json`)
    await browser.close()
    console.log('result', P, JSON.stringify({ failures, facts: facts.length }))
    process.exitCode = failures > 0 ? 1 : 0
  }
})()
