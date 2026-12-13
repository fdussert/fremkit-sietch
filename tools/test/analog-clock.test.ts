import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

/** Enough of an SVG/HTML node for the widget: attributes, children, and a textContent that clears. */
class Node {
  attrs: Record<string, string> = {}
  children: Node[] = []
  text = ''
  constructor(readonly tag: string) {}
  setAttribute(name: string, value: unknown) { this.attrs[name] = String(value) }
  getAttribute(name: string) { return this.attrs[name] ?? null }
  appendChild(child: Node) { this.children.push(child); return child }
  get textContent() { return this.text }
  set textContent(value: string) { this.text = value; this.children = [] }
}

/** Runs the widget against a stub bridge with the clock stopped at `iso`. */
function load(settings: Record<string, unknown>, iso = '2026-12-13T09:41:27.300Z', locale = 'en') {
  const html = readFileSync(new URL('../../widgets/analog-clock/index.html', import.meta.url), 'utf8')
  const fixed = Date.parse(iso)
  class FixedDate extends Date {
    constructor(...args: any[]) { if (args.length) super(...(args as [])); else super(fixed) }
  }
  const elements = new Map<string, Node>()
  const document = {
    documentElement: { lang: 'en' },
    getElementById: (id: string) => {
      if (!elements.has(id)) elements.set(id, new Node(id))
      return elements.get(id)
    },
    createElementNS: (_ns: string, tag: string) => new Node(tag),
  }
  let settingsChange: any
  let localeChange: any
  const api: any = {
    settings, locale,
    whenReady: (fn: any) => fn(),
    onSettings: (fn: any) => { settingsChange = fn },
    onLocale: (fn: any) => { localeChange = fn },
  }
  runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)![1], {
    Fremkit: api, document, Intl, Date: FixedDate, setTimeout: () => 0, clearTimeout: () => {},
  })
  const svg = elements.get('clock')!
  return {
    svg,
    document,
    text: (id: string) => elements.get(id)!.textContent,
    /** The rotation of the hands, hour first, in degrees. */
    angles: () => svg.children.filter((n) => n.attrs.transform).map((n) => Number(/rotate\(([-\d.]+)\)/.exec(n.attrs.transform)![1])),
    settings: (next: Record<string, unknown>) => { api.settings = next; settingsChange(next) },
    language: (value: string) => { api.locale = value; localeChange(value) },
  }
}

describe('analog-clock', () => {
  it('points the hands at the time in the chosen zone', () => {
    const w = load({ style: 'classic', timezone: 'Asia/Tokyo', seconds: true })
    // 09:41:27 UTC is 18:41:27 in Tokyo.
    expect(w.angles()).toEqual([200.5, 248.7, 162])
    expect(w.svg.attrs['aria-label']).toBe('18:41')
    expect(w.svg.attrs.class).toBe('classic')
  })

  it('drops the second hand when asked, and switches style without a reload', () => {
    const w = load({ style: 'classic', timezone: 'America/New_York', seconds: false })
    expect(w.angles()).toEqual([140.5, 248.7])
    w.settings({ style: 'modern', timezone: 'America/New_York', seconds: true })
    expect(w.svg.attrs.class).toBe('modern')
    expect(w.angles()).toHaveLength(3)
  })

  it('formats the date with the tokens, in the zone and the app language', () => {
    const w = load({ timezone: 'America/New_York', dateFormat: '[KW] DD.MM.YY ddd MMM' }, undefined, 'fr')
    expect(w.text('date')).toBe('KW 13.12.26 dim. déc.')
    // Past midnight on Kiritimati (UTC+14) while it is still the 13th in London.
    const ahead = load({ timezone: 'Pacific/Kiritimati', dateFormat: 'YYYY-MM-DD dddd' }, '2026-12-13T10:30:00Z')
    expect(ahead.text('date')).toBe('2026-12-14 Monday')
  })

  it('writes the language’s own long date when no pattern is set, and follows the app language', () => {
    // Against Intl rather than a literal: the punctuation of a full date moves between ICU versions.
    const full = (tag: string) => new Intl.DateTimeFormat(tag, { dateStyle: 'full', timeZone: 'Europe/Berlin' })
      .format(new Date('2026-12-13T09:41:27.300Z'))
    const w = load({ timezone: 'Europe/Berlin', dateFormat: '' }, undefined, 'fr')
    expect(w.text('date')).toBe(full('fr-FR'))
    w.language('en')
    expect(w.text('date')).toBe(full('en-GB'))
    // Not offered by the app yet; the widget is ready for the day it is.
    w.language('de')
    expect(w.text('date')).toBe(full('de-DE'))
    expect(w.document.documentElement.lang).toBe('de')
  })

  it('hides the date when it is switched off', () => {
    expect(load({ timezone: 'Europe/Berlin', showDate: false }).text('date')).toBe('')
  })

  it('names a zone it does not know, and keeps the clock running on this Mac’s time', () => {
    const w = load({ timezone: 'Mars/Olympus' }, undefined, 'fr')
    expect(w.text('status')).toBe('Fuseau inconnu : Mars/Olympus')
    expect(w.angles()).toHaveLength(3)
    expect(load({ timezone: 'Europe/Berlin' }).text('status')).toBe('')
  })
})
