import { describe, expect, it, vi } from 'vitest'
import { AnkiConnectClient, AnkiConnectError, corsConfigLine, explainFetchFailure, isSafari } from '../lib/anki-connect'
import { cleanWordRange, sentencesOf, wordBounds, wordContext, wordRangeAt } from '../lib/sentence'
import { formsToUnderline, savedWordRanges } from '../lib/underline'
import { exampleParts, posKey, verbFormLine } from '../lib/word-labels'

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'

function chapter(html: string): Document {
  return new DOMParser().parseFromString(`<html><body>${html}</body></html>`, 'text/html')
}

function rangeOf(doc: Document, id: string, word: string): Range {
  const el = doc.getElementById(id)!
  const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const at = node.data.indexOf(word)
    if (at >= 0) {
      const range = doc.createRange()
      range.setStart(node, at)
      range.setEnd(node, at + word.length)
      return range
    }
  }
  throw new Error('word not found')
}

describe('word context', () => {
  it('finds the sentence around the word, its position and the narrated fragment', () => {
    const doc = chapter('<p id="p"><span id="s1">Il pleuvait. </span><span id="s2">Elle chuchotait des mots doux.</span> Puis rien.</p>')
    const ctx = wordContext(rangeOf(doc, 's2', 'chuchotait'))
    expect(ctx).toEqual({ word: 'chuchotait', sentence: 'Elle chuchotait des mots doux.', wordPos: 5, fragment: '#s2' })
  })

  it('splits French sentences with the browser rules', () => {
    expect(sentencesOf('Bonjour. Ça va ? Oui !').map((s) => s.text.trim())).toEqual(['Bonjour.', 'Ça va ?', 'Oui !'])
  })

  it('finds the word under a double tap', () => {
    const doc = chapter('<p>Elle chuchotait</p>')
    const text = doc.querySelector('p')!.firstChild!
    const range = doc.createRange()
    range.setStart(text, 7)
    ;(doc as unknown as { caretRangeFromPoint: () => Range }).caretRangeFromPoint = () => range
    expect(wordRangeAt(doc, 10, 10)?.toString()).toBe('chuchotait')
  })
})

describe('picking a word, accents and elisions included', () => {
  const pick = (text: string, inside: string) => {
    const bounds = wordBounds(text, text.indexOf(inside) + 1)
    return bounds ? text.slice(bounds.from, bounds.to) : null
  }

  it.each([
    ['des étoiles palpitent.', 'étoiles', 'étoiles'],
    ['c’est sûrement Mlle Nogard.', 'sûrement', 'sûrement'],
    ['« Être ou ne pas être »', 'Être', 'Être'],
    ['une œuvre immense', 'œuvre', 'œuvre'],
    ['il va à l’école demain', 'école', 'école'],
    ["il va à l'école demain", 'école', 'école'],
    ['Aujourd’hui, maman est morte.', 'Aujourd’hui', 'Aujourd’hui'],
    ['C’est peut-être lui.', 'peut-être', 'peut-être'],
    ['jusqu’à demain', 'à', 'à'],
  ])('in "%s" a double tap on %s gives %s', (text, inside, expected) => {
    expect(pick(text, inside)).toBe(expected)
  })

  it('cuts a double-click selection to the word, keeping its accented first letter', () => {
    const doc = chapter('<p id="p">Dans le ciel, des «\u00a0étoiles\u00a0» et l’école.</p>')
    const text = doc.getElementById('p')!.firstChild!
    const select = (from: string, to: string) => {
      const data = text.textContent!
      const range = doc.createRange()
      range.setStart(text, data.indexOf(from))
      range.setEnd(text, data.indexOf(to) + to.length)
      return cleanWordRange(range)?.toString()
    }
    expect(select('«', '»')).toBe('étoiles')
    expect(select('l’école', 'l’école')).toBe('école')
    expect(select('étoiles', 'étoiles')).toBe('étoiles')
  })

  it('finds the accented word under a double tap', () => {
    const doc = chapter('<p>des étoiles palpitent</p>')
    const text = doc.querySelector('p')!.firstChild!
    const range = doc.createRange()
    range.setStart(text, 4)
    ;(doc as unknown as { caretRangeFromPoint: () => Range }).caretRangeFromPoint = () => range
    expect(wordRangeAt(doc, 10, 10)?.toString()).toBe('étoiles')
  })
})

describe('the whole sentence', () => {
  it('keeps a sentence whole across source line breaks and inline elements', () => {
    const doc = chapter(
      '<p id="p"><span>—\u00a0Oui. C’est prêt.</span></p><p id="q"><span lang="FR">Les trois frères Salta allèrent en\nchœur chercher une <i>grande</i> boîte de\npolystyrène d’où ils sortirent une sphère.</span> Puis rien.</p>',
    )
    const ctx = wordContext(rangeOf(doc, 'q', 'allèrent'))
    expect(ctx?.sentence).toBe('Les trois frères Salta allèrent en chœur chercher une grande boîte de polystyrène d’où ils sortirent une sphère.')
    expect(ctx?.wordPos).toBe(23)
  })

  it('reads past a line break inside a dialogue line', () => {
    const doc = chapter('<p id="d"><span>—\u00a0Va ouvrir, c’est sûrement Mlle\nNogard.</span></p>')
    expect(wordContext(rangeOf(doc, 'd', 'sûrement'))?.sentence).toBe('— Va ouvrir, c’est sûrement Mlle Nogard.')
  })
})

describe('underlining saved words', () => {
  it('finds every written form of saved lemmas, even across bold word starts, but not known words', () => {
    const forms = formsToUnderline([
      { lemma: 'chuchoter', status: 'learning', forms: ['chuchotait', 'chuchote'] },
      { lemma: 'maison', status: 'known', forms: ['maison'] },
    ])
    expect([...forms].sort()).toEqual(['chuchotait', 'chuchote'])
    const doc = chapter('<p>Elle <b data-bo-inert>chu</b>chotait. Il chuchote dans la maison. L’ombre chuchote.</p>')
    expect(savedWordRanges(doc, forms).map((r) => r.toString())).toEqual(['chuchotait', 'chuchote', 'chuchote'])
  })
})

describe('labels', () => {
  it("names Reverso's parts of speech and keeps its verb form words", () => {
    expect(posKey('v')).toBe('category.verb')
    expect(posKey('N.')).toBe('category.noun')
    expect(posKey('xyz')).toBeNull()
    expect(verbFormLine({ mood: 'Indicatif', tense: 'Imparfait', person: 'il/elle' })).toBe('Indicatif Imparfait, il/elle')
    expect(verbFormLine({ mood: 'Infinitif', tense: 'Présent', person: null })).toBe('Infinitif Présent')
  })

  it('renders Reverso examples as text with marked parts, never as markup', () => {
    expect(exampleParts('Elle <em>chuchotait</em> &amp; <script>x</script>riait')).toEqual([
      { text: 'Elle ', marked: false },
      { text: 'chuchotait', marked: true },
      { text: ' & xriait', marked: false },
    ])
  })
})

describe('AnkiConnect error mapping', () => {
  const settings = { url: 'http://127.0.0.1:8765', apiKey: '', deck: 'Words' }

  it('treats Safari as unsupported without calling Anki', async () => {
    const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>()
    expect(isSafari(SAFARI)).toBe(true)
    expect(isSafari(CHROME)).toBe(false)
    await expect(new AnkiConnectClient(settings, fetchImpl, SAFARI).version()).rejects.toMatchObject({ failure: 'safari' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('tells not running, CORS and the local network prompt apart', async () => {
    const network = new TypeError('Failed to fetch')
    await expect(explainFetchFailure(network, () => Promise.resolve('unreachable'), () => Promise.resolve('granted'))).resolves.toMatchObject({ failure: 'not-running' })
    await expect(explainFetchFailure(network, () => Promise.resolve('reachable'), () => Promise.resolve('unknown'))).resolves.toMatchObject({ failure: 'cors' })
    await expect(explainFetchFailure(network, () => Promise.resolve('reachable'), () => Promise.resolve('prompt'))).resolves.toMatchObject({ failure: 'local-network' })
  })

  it('reads Anki errors, including a wrong API key', async () => {
    const reply = (body: unknown) => vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(() => Promise.resolve(new Response(JSON.stringify(body))))
    await expect(new AnkiConnectClient(settings, reply({ result: 6, error: null }), CHROME).version()).resolves.toBe(6)
    await expect(new AnkiConnectClient(settings, reply({ result: null, error: 'valid api key must be provided' }), CHROME).version()).rejects.toMatchObject({ failure: 'api-key' })
    await expect(new AnkiConnectClient(settings, reply({ result: null, error: 'deck was not found' }), CHROME).version()).rejects.toMatchObject({ failure: 'anki-error' })
    await expect(new AnkiConnectClient(settings, reply({ nope: 1 }), CHROME).version()).rejects.toBeInstanceOf(AnkiConnectError)
  })

  it('updates the note that has the same BookOrbitId instead of adding a second one', async () => {
    const calls: { action: string; params: Record<string, unknown> }[] = []
    const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>((_url, init) => {
      const body = JSON.parse(String(init?.body)) as { action: string; params: Record<string, unknown> }
      calls.push(body)
      const result = body.action === 'findNotes' ? [42] : null
      return Promise.resolve(new Response(JSON.stringify({ result, error: null })))
    })
    const fields = { BookOrbitId: 'bookorbit-word-7' } as never
    const id = await new AnkiConnectClient(settings, fetchImpl, CHROME).upsertNote({ wordId: 7, fields, hash: 'h', audio: null }, null)
    expect(id).toBe(42)
    expect(calls.map((c) => c.action)).toEqual(['findNotes', 'updateNoteFields'])
    expect(String(calls[0]!.params.query)).toContain('"BookOrbitId:bookorbit-word-7"')
  })

  it('shows the exact CORS line for this site', () => {
    expect(corsConfigLine('https://bookorbit.example.com')).toBe('"webCorsOriginList": ["http://localhost", "https://bookorbit.example.com"]')
  })
})
