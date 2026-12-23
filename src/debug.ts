// In-memory log shown in Settings > Debug log. Never log the access code.
const MAX_ENTRIES = 200

const entries: string[] = []
let listener: (() => void) | null = null

export function log(message: string): void {
  const entry = `[${new Date().toLocaleTimeString('en-US', { hour12: false })}] ${message}`
  console.log(entry)
  entries.push(entry)
  if (entries.length > MAX_ENTRIES) entries.shift()
  listener?.()
}

export function logEntries(): readonly string[] {
  return entries
}

export function clearLog(): void {
  entries.length = 0
  listener?.()
}

export function onLogChange(fn: (() => void) | null): void {
  listener = fn
}
