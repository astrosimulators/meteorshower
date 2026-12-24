// SPDX-License-Identifier: AGPL-3.0-only
import { solveMeteorBatch } from './meteor-flight.js';

self.onmessage = ({ data: batch }) => {
  const start = performance.now();
  const result = solveMeteorBatch(batch);
  const workMs = performance.now() - start;
  self.postMessage({ result, workMs }, [result.samples.buffer, result.atlas.buffer]);
};

self.postMessage({ ready: true });
