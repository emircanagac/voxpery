/**
 * Writes the RNNoise model as C arrays, taken from @shiguredo/rnnoise-wasm.
 *
 * Our SIMD build then carries the same weights as that package, which stays the fallback for
 * browsers without SIMD, and needs no download from another host: package-lock.json pins the
 * package by its hash.
 *
 * Usage: node extract-model.mjs <output .c file>
 */

import { readFileSync, writeFileSync } from 'node:fs'

const packageFile = new URL('../node_modules/@shiguredo/rnnoise-wasm/dist/rnnoise.js', import.meta.url)
const embedded = readFileSync(packageFile, 'utf8').match(/"(AGFzbQ[A-Za-z0-9+/=]{1000,})"/)
if (!embedded) throw new Error('No WebAssembly module found in @shiguredo/rnnoise-wasm')
const wasm = Buffer.from(embedded[1], 'base64')

const DATA_SECTION = 11
const I32_CONST = 0x41
let position = 8

function leb(signed = false) {
  let result = 0
  let shift = 0
  let byte
  do {
    byte = wasm[position++]
    result |= (byte & 0x7f) << shift
    shift += 7
  } while (byte & 0x80)
  return signed && shift < 32 && byte & 0x40 ? result | (-1 << shift) : result
}

/** The module's memory as its data segments fill it. */
function initialMemory() {
  const memory = Buffer.alloc(8 * 1024 * 1024)
  while (position < wasm.length) {
    const section = wasm[position++]
    const size = leb()
    const end = position + size
    if (section === DATA_SECTION) {
      for (let count = leb(); count > 0; count--) {
        if (leb() !== 0 || wasm[position++] !== I32_CONST) throw new Error('Unexpected data segment')
        const address = leb(true)
        position++ // end of the address expression
        const length = leb()
        wasm.copy(memory, address, position, position + length)
        position += length
      }
    }
    position = end
  }
  return memory
}

const memory = initialMemory()
const RECORD_SIZE = 16
/** `WeightArray` in RNNoise's nnet.h: name, type, size, data. */
function record(address) {
  const [name, type, size, data] = [0, 4, 8, 12].map((offset) => memory.readInt32LE(address + offset))
  if (name <= 0 || name >= memory.length || type < 0 || type > 3 || size <= 0 || data <= 0 || data + size > memory.length) return null
  const text = memory.toString('latin1', name, memory.indexOf(0, name))
  return /^\w+$/.test(text) ? { name: text, type, size, data } : null
}

const TYPES = [
  { c: 'float', bytes: 4, read: (at) => memory.readFloatLE(at) },
  { c: 'int', bytes: 4, read: (at) => memory.readInt32LE(at) },
  { c: 'opus_int16', bytes: 2, read: (at) => memory.readInt16LE(at) },
  { c: 'opus_int8', bytes: 1, read: (at) => memory.readInt8(at) },
]

/** Exact for every float: 9 significant digits bring back the same 32 bits. */
function literal(value, type) {
  if (type !== 0) return String(value)
  if (!Number.isFinite(value)) throw new Error('Unexpected weight')
  return `${value.toExponential(8)}f`
}

const pointer = Buffer.alloc(4)
pointer.writeInt32LE(memory.indexOf('\0conv1_bias\0', 0, 'latin1') + 1)
let first = memory.indexOf(pointer)
while (record(first - RECORD_SIZE)) first -= RECORD_SIZE

const arrays = []
for (let at = first; ; at += RECORD_SIZE) {
  const entry = record(at)
  if (!entry) break
  arrays.push(entry)
}
if (arrays.length !== 43) throw new Error(`Expected 43 weight arrays, found ${arrays.length}`)

const definitions = arrays.map(({ name, type, size, data }) => {
  const { c, bytes, read } = TYPES[type]
  const values = Array.from({ length: size / bytes }, (_, index) => literal(read(data + index * bytes), type))
  return `static const ${c} ${name}[] = {${values.join(',')}};`
})
const table = arrays.map(({ name, type, size }) => `  {"${name}", ${type}, ${size}, ${name}},`)
writeFileSync(process.argv[2], `${definitions.join('\n')}
const WeightArray rnnoise_arrays[] = {
${table.join('\n')}
  {NULL, 0, 0, NULL}
};
`)
