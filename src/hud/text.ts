import { getTextWidth, pxTruncate } from '@evenrealities/pretext'

export const LINE_HEIGHT = 27
const MARKER = '> '
export const MARKER_W = getTextWidth(MARKER)
const NAV_ROWS = 7

// The host font is proportional, so build indents and centering from spaces
// measured in pixels.
function spaces(px: number): string {
  return ' '.repeat(Math.max(0, Math.round(px / getTextWidth(' '))))
}

const INDENT = spaces(getTextWidth(MARKER))

export function fit(text: string, px: number): string {
  return pxTruncate(text.replace(/\s+/g, ' ').trim(), px)
}

// Wraps text to a few lines and ends it with "..." when it does not fit.
export function clamp(text: string, px: number, maxLines: number): string {
  const words = text.replace(/\s+/g, ' ').trim().split(' ')
  const lines: string[] = []
  while (words.length && lines.length < maxLines - 1) {
    let line = words.shift()!
    while (words.length && getTextWidth(`${line} ${words[0]}`) <= px) line += ` ${words.shift()}`
    lines.push(fit(line, px))
  }
  if (words.length) lines.push(fit(words.join(' '), px))
  return lines.join('\n')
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

export function navWindow(count: number, index: number, rows = NAV_ROWS): NavWindow {
  const start = Math.max(0, Math.min(index - Math.floor(rows / 2), count - rows))
  const end = Math.min(count, start + rows)
  return { start, end, above: start > 0, below: end < count }
}

// Menu column: a window of rows around the selection. The arrow rows are always
// reserved so the list does not jump when it starts to scroll.
export function navText(labels: readonly string[], index: number, px: number): string {
  const { start, end, above, below } = navWindow(labels.length, index)
  const arrow = (glyph: string) => spaces((px - getTextWidth(glyph)) / 2) + glyph
  const labelPx = px - MARKER_W
  const rows = labels.slice(start, end).map((label, i) =>
    (start + i === index ? MARKER : INDENT) + fit(label, labelPx))
  const scrolls = labels.length > NAV_ROWS
  return [
    ...(scrolls ? [above ? arrow('↑') : ' '] : []),
    ...rows,
    ...(scrolls && below ? [arrow('↓')] : []),
  ].join('\n')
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
