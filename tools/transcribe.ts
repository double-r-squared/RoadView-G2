import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { hint } from '../worker/voice/hint'

interface Line { ready?: boolean; text?: string; error?: string }

// Keeps one tools/transcribe.py running and sends it one recording at a time.
export class LocalTranscriber {
  private child: ChildProcessWithoutNullStreams | null = null
  private waiting: ((line: Line) => void)[] = []
  private queue: Promise<unknown> = Promise.resolve()

  // Loading the model takes a moment, so call this before the first recording.
  start(): void {
    if (this.child) return
    const child = spawn('python3', ['tools/transcribe.py', hint(null)])
    this.child = child
    let problem = ''
    child.stderr.on('data', (data) => { problem = String(data).trim().split('\n').at(-1) ?? '' })
    createInterface({ input: child.stdout }).on('line', (text) => {
      const line = JSON.parse(text) as Line
      if (!line.ready) this.waiting.shift()?.(line)
    })
    const end = (reason: string) => {
      if (this.child !== child) return
      this.child = null
      for (const done of this.waiting.splice(0)) done({ error: reason })
    }
    child.stdin.on('error', () => {})
    child.on('error', (err) => end(err.message))
    child.on('exit', () => end(problem || 'The transcriber stopped'))
  }

  stop(): void {
    this.child?.kill()
  }

  transcribe(audio: Buffer): Promise<string> {
    const result = this.queue.then(() => new Promise<string>((done, fail) => {
      this.start()
      this.waiting.push((line) => line.error ? fail(new Error(line.error)) : done(line.text ?? ''))
      const length = Buffer.alloc(4)
      length.writeUInt32BE(audio.length)
      this.child!.stdin.write(Buffer.concat([length, audio]))
    }))
    this.queue = result.catch(() => {})
    return result
  }
}
