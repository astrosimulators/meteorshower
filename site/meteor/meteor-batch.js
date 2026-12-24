// SPDX-License-Identifier: AGPL-3.0-only
// Packed sample order shared by the worker and the playback renderer.
// Position (km), received flux, packed RGB after reddening,
// then three linear RGB fluxes before atmospheric transfer.
export const flightStride = 8;

export function receiveMeteorBatch({ samples, atlas, events }) {
  for (const { meteor, train } of events) {
    meteor.directSlot = null;
    meteor.samples = samples.subarray(meteor.sampleOffset, meteor.sampleOffset + meteor.sampleCount * flightStride);
    meteor.atlas = atlas.subarray(meteor.atlasOffset, meteor.atlasOffset + meteor.atlasLength);
    // A train can outlive its batch by an hour. Retain only its own atlas row.
    if (!train) continue;
    train.directSlot = null;
    train.slot = null;
    train.atlas = atlas.slice(train.atlasOffset, train.atlasOffset + train.atlasLength);
  }
  return events;
}
