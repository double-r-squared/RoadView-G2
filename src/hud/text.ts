import { getTextWidth, measureTextWrap, pxTruncate } from '@evenrealities/pretext'

export const LINE_HEIGHT = 27
const MARKER = '> '
export const MARKER_W = getTextWidth(MARKER)

// The host font is proportional, so build indents and centering from spaces
// measured in pixels.
function spaces(px: number): string {
  return ' '.repeat(Math.max(0, Math.round(px / getTextWidth(' '))))
}

const INDENT = spaces(getTextWidth(MARKER))

export function fit(text: string, px: number): string {
  return pxTruncate(text.replace(/\s+/g, ' ').trim(), px)
}

// Keeps the direction at the end of a name that is cut: "Fayette..., N".
export function fitName(name: string, px: number): string {
  const [, place, side] = /^(.+)(, [NSEW][NSEWB]?)$/.exec(name) ?? []
  return side && getTextWidth(name) > px ? fit(place, px - getTextWidth(side)) + side : fit(name, px)
}

// Whether the glasses show all of a text without scrolling, with a line to spare
// in case they wrap it differently.
export function fitsBox(text: string, width: number, height: number): boolean {
  return !text || measureTextWrap(text, width).height <= height - LINE_HEIGHT
}

export function alignRight(text: string, px: number): string {
  return text && spaces(px - getTextWidth(text) - 2) + text
}

export interface NavWindow {
  start: number
  end: number
  above: boolean
  below: boolean
}

// Which labels fit in a list of a number of lines, with the selection in the
// middle where possible. An arrow takes the place of the label at an edge, only
// where there is more to scroll to.
export function navWindow(count: number, index: number, lines: number): NavWindow {
  const top = Math.max(0, Math.min(index - Math.floor(lines / 2), count - lines))
  const above = top > 0
  const below = top + lines < count
  return { start: above ? top + 1 : 0, end: below ? top + lines - 1 : count, above, below }
}

export function navText(labels: readonly string[], index: number, px: number, lines: number): string {
  const { start, end, above, below } = navWindow(labels.length, index, lines)
  const arrow = (glyph: string) => spaces((px - getTextWidth(glyph)) / 2) + glyph
  const rows = labels.slice(start, end).map((label, i) =>
    (start + i === index ? MARKER : INDENT) + fitName(label, px - MARKER_W))
  return [...(above ? [arrow('↑')] : []), ...rows, ...(below ? [arrow('↓')] : [])].join('\n')
}

// WSDOT titles repeat the road: "I-5 at MP 163.7: Spokane St". In a list that
// already belongs to a road, the part after the milepost is what matters.
export function shortTitle(title: string): string {
  return /\bMP\s*[\d.]+\s*:\s*(\S.*)$/i.exec(title)?.[1] ?? title
}

export function clock(time = Date.now()): string {
  return new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

// Animated lines from Autumn G2, drawn with connected rule characters.
const RULE_CELLS = 27
const WAVE = '────════━━━━════────'
export const RULE = '─'.repeat(RULE_CELLS)

// While listening, a thick band grows and shrinks in the middle.
export function listeningRule(step: number): string {
  const half = [1, 2, 3, 4, 3, 2][step % 6]
  const side = '─'.repeat((RULE_CELLS - 1) / 2 - half - 4) + '════'
  return side + '━'.repeat(half * 2 + 1) + [...side].reverse().join('')
}

// While working, a wave crosses from left to right.
export function workingRule(step: number): string {
  const start = (step % 24) * 2 - WAVE.length
  return Array.from({ length: RULE_CELLS }, (_, i) => WAVE[i - start] ?? '─').join('')
}
