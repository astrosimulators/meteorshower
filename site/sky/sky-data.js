// SPDX-License-Identifier: AGPL-3.0-only
import { siteResource } from '../resources.js';

// Install required catalog tables once, before the first sky calculation.
async function read(signal, path, register) {
  const response = await fetch(siteResource('skydata/' + path), {
    signal, priority: 'high',
  });
  if (!response.ok) throw Error(path + ' HTTP ' + response.status);
  return { path, register, bytes: new Uint8Array(await response.arrayBuffer()) };
}

export async function loadSkyData(signal) {
  const tables = await Promise.all([
    read(signal, 'stars.bin', 'hip_register'),
    read(signal, 'galactic-light.bin', 'galactic_register'),
  ]);

  return engine => {
    for (const { path, register, bytes } of tables) {
      const ptr = engine._malloc(bytes.length);
      if (!ptr) throw Error('Could not allocate ' + path);
      engine.writeArrayToMemory(bytes, ptr);
      const ok = engine.ccall(register, 'number', ['number', 'number'], [ptr, bytes.length]);
      // Successful registration transfers ownership to the engine.
      if (!ok) {
        engine._free(ptr);
        throw Error('Invalid sky data in ' + path);
      }
    }
    tables.length = 0;
  };
}
