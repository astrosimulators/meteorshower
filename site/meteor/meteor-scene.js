// SPDX-License-Identifier: AGPL-3.0-only
import { refractionAngle } from '../sky/refraction.js';
import { chordOutsideView } from './meteor-culling.js';
import { headMargin, queueMeteorHeadEffects } from './meteor-renderer.js';
import { createMeteorWebGL } from './meteor-webgl.js';

export function createMeteorScene(engine, { meteorCamera, projectVisible }) {
  const effects = createMeteorWebGL(engine.glContext);
  const trails = effects.physicalTrails;
  let pending = false;

  function clear() {
    trails.clearResidents();
    trails.begin(0, false);
    trails.releaseUnused();
    pending = false;
  }

  return {
    get residentCount() { return trails.residentCount; },
    setAppearance: trails.setAppearance,
    report: trails.report,
    clear,
    removeTrain(train) {
      trails.removeResident(train);
    },
    prepare({ time, active, trains }, showTrains, width, height, dpr, detail) {
      const drawTrains = showTrains && trains.length > 0;
      if (!active.length && !drawTrains) {
        // Release the last frame's references during quiet gaps. Hidden
        // trains can still own slots in the resident atlas until expiry.
        if (pending && !trains.length) clear();
        return null;
      }
      pending = true;
      const { rotation, x, y, refraction, visibility, flashContrast } = meteorCamera();
      const angularMargin = 0.00002 + 2 * refractionAngle(0, refraction);
      // The short side defines Stellarium's field of view. Its stereographic
      // projection has radius width * |x| * tan(angle / 2) in CSS pixels.
      const pixelsPerRadian = width * Math.abs(x) / 2;
      const cornerScale = 1 + (0.5 / x) ** 2 + (0.5 / y) ** 2;
      const camera = { rotation, x, y, refraction, angularMargin, pixelsPerRadian, detail,
        maxPixelsPerRadian: pixelsPerRadian * cornerScale, visibility };
      const viewport = { width, height, effects };
      effects.begin(time, drawTrains);
      const directCutoff = trails.beginTrains(trains.length, camera, dpr);
      if (drawTrains) {
        trains.after(directCutoff, train => {
          const age = time - train.birth;
          if (train.persistent && age >= train.residentAge) {
            trails.matureTrain(train, age, camera, width, height, 1 / dpr);
          } else {
            trails.noteUnbaked(train);
            trails.train(train, age, camera, width, height, 1 / dpr);
          }
        });
      }
      for (const { meteor, age, head, headVisible } of active) {
        const at = headVisible && head.responseIndex;
        head.contrast = at ? engine.HEAPF64[at] : flashContrast;
        trails.meteor(meteor, age, camera, width, height, 1 / dpr, head.contrast);
        if (at) {
          head.pointGain = engine.HEAPF64[at + 1];
          head.chroma = engine.HEAPF64[at + 2];
        }
        if (!headVisible) continue;
        const tip = Math.floor(age / meteor.dt);
        if (!chordOutsideView(meteor.samples, tip, tip + 1, camera, width, height, headMargin(head.flux)))
          queueMeteorHeadEffects(meteor, age, visibility, projectVisible, viewport, head);
      }
      return effects.prepare(width, height, dpr, camera);
    },
    dispose: effects.dispose,
  };
}
