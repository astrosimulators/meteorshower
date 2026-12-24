// SPDX-License-Identifier: AGPL-3.0-only
import { loadDialogResource } from '../resources.js';
import { radians } from '../math.js';
import { visibleRadiantHeight } from '../sky/observing.js';

// Only the coast is shared across dialog sessions. Coverage belongs to the
// current set of peaks and is released when the visitor closes the map.
export function createMapCanvas(canvas) {
  const { width, height } = canvas;
  const context = canvas.getContext('2d');
  let coastRequest;

  async function loadCoast() {
    const land = await loadDialogResource('skydata/world-land.json');
    return coastPath(land, width, height);
  }

  function coast() {
    coastRequest ??= loadCoast().catch(() => {
      // Coverage and coordinates remain usable. Retry the coast on next open.
      coastRequest = undefined;
      return null;
    });
    return coastRequest;
  }

  // Allocate the mask only after the caller has checked that this is
  // still the selected year. The canvas keeps the composite, not the mask.
  function draw(outlines, peaks) {
    const shade = coverageMask(width, height, peaks);
    context.fillStyle = '#141414';
    context.fillRect(0, 0, width, height);
    context.fillStyle = '#2e2e2e';
    if (outlines) context.fill(outlines, 'evenodd');
    if (shade) context.drawImage(shade, 0, 0);
    drawOutlines(context, outlines, width, height);
    return Boolean(shade);
  }

  return { coast, draw };
}

function coastPath(land, width, height) {
  const coast = new Path2D();
  for (const polygon of land) {
    for (const ring of polygon) {
      for (const [index, [lon, lat]] of ring.entries()) {
        const x = (lon + 180) / 360 * width;
        const y = (90 - lat) / 180 * height;
        if (index === 0) coast.moveTo(x, y);
        else coast.lineTo(x, y);
      }
      coast.closePath();
    }
  }
  return coast;
}

function drawOutlines(context, coast, width, height) {
  context.strokeStyle = '#d7d7d752';
  context.lineWidth = 1;
  if (coast) context.stroke(coast);
  context.strokeStyle = '#dedede24';
  context.beginPath();
  for (let x = width / 6; x < width - 0.1; x += width / 6) {
    context.moveTo(x, 0);
    context.lineTo(x, height);
  }
  for (let y = height / 6; y < height - 0.1; y += height / 6) {
    context.moveTo(0, y);
    context.lineTo(width, y);
  }
  context.stroke();
}

// Stripe overlaps in one pass. Each pixel shows one peak at its own radiant height.
function coverageMask(width, height, peaks) {
  if (!peaks.length) return null;
  const visible = [];
  const heights = [];
  const mask = new ImageData(width, height);
  const longitudeTrig = Array.from({ length: width }, (_, x) => {
    const longitude = ((x + 0.5) / width * 360 - 180) * radians;
    return [Math.cos(longitude), Math.sin(longitude)];
  });
  const zenith = [0, 0, 0];
  let pixel = 0;
  let hasViewingArea = false;
  for (let y = 0; y < height; y += 1) {
    const latitude = (90 - (y + 0.5) / height * 180) * radians;
    const cosine = Math.cos(latitude);
    zenith[2] = Math.sin(latitude);
    for (let x = 0; x < width; x += 1) {
      const [cosLongitude, sinLongitude] = longitudeTrig[x];
      zenith[0] = cosine * cosLongitude;
      zenith[1] = cosine * sinLongitude;
      visible.length = 0;
      for (let i = 0; i < peaks.length; ++i) {
        heights[i] = visibleRadiantHeight(peaks[i].geometry, zenith);
        if (heights[i] > 0) visible.push(i);
      }
      if (visible.length) {
        hasViewingArea = true;
        const index = visible[Math.floor((x + y) / 8) % visible.length];
        const pixels = mask.data;
        pixels.set(peaks[index].color, pixel);
        pixels[pixel + 3] = 83 + 97 * Math.sqrt(heights[index]);
      }
      pixel += 4;
    }
  }
  if (!hasViewingArea) return null;
  const shade = document.createElement('canvas');
  shade.width = width;
  shade.height = height;
  shade.getContext('2d').putImageData(mask, 0, 0);
  return shade;
}
