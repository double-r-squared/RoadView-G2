// Makes a camera picture fit the widget. The Even app crops a picture to its box,
// and a box is at most 100x100, so each picture is scaled here, whole, and split
// over two boxes side by side. The work happens in picture.wasm, built from
// worker/wasm/picture.ts.

// Left and right half as base64 PNG, or null when the picture cannot be used.
export type ConvertPicture = (jpeg: Uint8Array) => [string, string] | null

const FILE_SPACING = 8192

interface Exports {
  memory: WebAssembly.Memory
  output: WebAssembly.Global
  input(size: number): number
  convert(size: number): number
}

export function pictureConverter(module: WebAssembly.Module): ConvertPicture {
  const { memory, output, input, convert } = new WebAssembly.Instance(module).exports as unknown as Exports
  const file = (index: number, size: number) =>
    btoa(String.fromCharCode(...new Uint8Array(memory.buffer, output.value + index * FILE_SPACING, size)))
  return (jpeg) => {
    const start = input(jpeg.length) // may replace memory.buffer
    new Uint8Array(memory.buffer, start, jpeg.length).set(jpeg)
    const size = convert(jpeg.length)
    return size ? [file(0, size), file(1, size)] : null
  }
}
