// SPDX-License-Identifier: AGPL-3.0-only
// Use the engine's libwebp build for both photographs and data textures.
// Canvas color management or premultiplication would alter the material atlas.
const kernel = new URL('../vendor/panorama.wasm', import.meta.url);
kernel.search = new URL(import.meta.url).search;
async function loadDecoder() {
  const response = await fetch(kernel);
  if (!response.ok) throw Error('Cannot load panorama decoder');
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
  const codec = instance.exports;
  codec._initialize();

  const side = 512;
  const bytes = side * side * 4;
  const dimensions = codec.malloc(8);
  const output = codec.malloc(bytes);
  if (!dimensions || !output) throw Error('Cannot allocate panorama decoder');
  const memory = new Uint8Array(codec.memory.buffer);
  const size = new Int32Array(memory.buffer, dimensions, 2);

  function decode(encoded, recycled) {
    const length = encoded.byteLength;
    const input = codec.malloc(length);
    if (!input) return null;
    try {
      memory.set(new Uint8Array(encoded), input);
      if (!codec.WebPGetInfo(input, length, dimensions, dimensions + 4) ||
          size[0] !== side || size[1] !== side ||
          !codec.WebPDecodeRGBAInto(input, length, output, bytes, side * 4)) return null;
      const pixels = recycled ?? new Uint8Array(bytes);
      pixels.set(memory.subarray(output, output + bytes));
      return pixels;
    } finally {
      codec.free(input);
    }
  }

  return decode;
}

// Install the handler synchronously. Messages may arrive while the
// worker is still downloading or compiling the decoder.
const decoder = loadDecoder().catch(() => {
  self.postMessage({ failed: true });
  return null;
});
self.onmessage = async ({ data: { encoded, recycled } }) => {
  const decode = await decoder;
  if (!decode) return;
  const pixels = decode(encoded, recycled);
  self.postMessage(pixels, pixels ? [pixels.buffer] : []);
};
