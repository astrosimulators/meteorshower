// SPDX-License-Identifier: AGPL-3.0-only

export function setupRadiantOverlay(stage, canvas) {
  const radiantMarker = stage.querySelector('#radiant-marker');
  const radiantLabel = radiantMarker.querySelector('#radiant-label');
  const radiantName = radiantLabel.querySelector('#radiant-name');
  const editRadiant = radiantLabel.querySelector('#edit-radiant');
  const header = stage.querySelector('.stage-header');
  const details = stage.querySelector('.shower-dock-details');
  const radiantObstacles = stage.querySelectorAll('.stage-header > *, .sky-badges, .stage-bottom > *, #radiant-picker > *');

  let drawnRadiant = null;
  let radius;
  let padding;
  let radiantLabelWidth = 0;
  let radiantLabelHeight = 0;
  let labelLeft;
  let labelTop;
  let radiantLayoutChanged = false;
  let radiantObstaclesInView = [];
  function measureControls() {
    const origin = stage.getBoundingClientRect();
    radiantObstaclesInView = Array.from(radiantObstacles, element => element.getBoundingClientRect())
      .filter(rect => rect.width && rect.height)
      .map(rect => [rect.left - origin.left, rect.top - origin.top, rect.right - origin.left, rect.bottom - origin.top]);
    radiantLayoutChanged = true;
    return origin;
  }
  const radiantLayout = new ResizeObserver(measureControls);
  radiantLayout.observe(stage);
  radiantLayout.observe(radiantLabel);
  for (const group of stage.querySelectorAll('.stage-header, .stage-bottom')) {
    radiantLayout.observe(group, { box: 'border-box' });
  }
  for (const element of radiantObstacles) radiantLayout.observe(element, { box: 'border-box' });

  function radiantInView(width, height, viewing, visible, project) {
    if (!visible || !viewing) return null;
    const point = project(viewing.radiant);
    return point && point[0] >= 0 && point[0] <= width
      && point[1] >= 0 && point[1] <= height ? point : null;
  }

  const ringRadius = () => parseFloat(getComputedStyle(radiantMarker, '::before').width) / 2;
  const overlapsControls = (left, top, right, bottom) => radiantObstaclesInView.some(
    ([controlLeft, controlTop, controlRight, controlBottom]) =>
      left < controlRight && right > controlLeft && top < controlBottom && bottom > controlTop
  );
  function hasRoom(width, height, x, y, clearance) {
    return Math.min(x, y, width - x, height - y) >= clearance &&
      !overlapsControls(x - clearance, y - clearance, x + clearance, y + clearance);
  }

  function drawRadiant(width, height, point, resizedView) {
    if (radiantMarker.hidden) radiantMarker.hidden = false;
    if (!drawnRadiant || resizedView || radiantLayoutChanged) {
      // The CSS ring scales with type. Read it only when layout changes.
      radius = ringRadius();
      padding = radius * 0.5;
      radiantLabelWidth = radiantLabel.offsetWidth;
      radiantLabelHeight = radiantLabel.offsetHeight;
    }
    const [x, y] = point;
    const halfHeight = radiantLabelHeight / 2;
    // A long localized name may fit neither side of a centered radiant.
    // Work in stage coordinates and use the same collision test in every direction.
    const fits = (left, top) => left >= padding && left + radiantLabelWidth <= width - padding &&
      top >= padding && top + radiantLabelHeight <= height - padding &&
      !overlapsControls(left, top, left + radiantLabelWidth, top + radiantLabelHeight);
    const gap = radius + 1.5 * padding;
    let left = x + gap;
    let top = y - halfHeight;
    let placed = fits(left, top);
    if (!placed) {
      left = x - gap - radiantLabelWidth;
      placed = fits(left, top);
    }
    if (!placed) {
      left = Math.max(padding, Math.min(x - radiantLabelWidth / 2, width - radiantLabelWidth - padding));
      top = y + gap;
      placed = fits(left, top);
      if (!placed) {
        top = y - gap - radiantLabelHeight;
        placed = fits(left, top);
      }
    }
    labelLeft = left;
    labelTop = top;
    radiantLabel.style.visibility = placed ? '' : 'hidden';
    radiantLabel.style.transform = `translate(${left - x}px, ${top - y}px)`;
    radiantMarker.style.visibility = hasRoom(width, height, x, y, radius + padding) ? '' : 'hidden';
    radiantMarker.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    radiantLayoutChanged = false;
  }

  // Hover and taps share the last drawn geometry in canvas CSS pixels.
  function hit(x, y) {
    if (!drawnRadiant || editRadiant.hidden || radiantMarker.style.visibility === 'hidden') return false;
    // A target three ring diameters tall scales with the label (45–49 CSS pixels).
    const reach = 3 * radius;
    if (Math.hypot(x - drawnRadiant[0], y - drawnRadiant[1]) <= reach) return true;
    if (radiantLabel.style.visibility === 'hidden') return false;
    const inset = Math.max(0, reach - radiantLabelHeight / 2);
    return x >= labelLeft - inset && x <= labelLeft + radiantLabelWidth + inset
      && y >= labelTop - inset && y <= labelTop + radiantLabelHeight + inset;
  }

  // Leave pointer capture and dragging to Stellarium. Recheck a stationary
  // pointer when the marker moves, changes sides, or goes out of view.
  let hover;
  function updateCursor() {
    editRadiant.toggleAttribute('data-hover', !!hover && hit(hover.x, hover.y));
  }
  function trackPointer(event) {
    if (event.pointerType === 'touch' || event.buttons) return;
    hover = { x: event.offsetX, y: event.offsetY };
    updateCursor();
  }
  function clearPointer() {
    if (!hover) return;
    hover = undefined;
    updateCursor();
  }
  for (const type of ['pointerenter', 'pointermove', 'pointerup']) {
    canvas.addEventListener(type, trackPointer);
  }
  for (const type of ['pointerdown', 'pointerleave', 'pointercancel']) {
    canvas.addEventListener(type, clearPointer);
  }

  function render(width, height, resizedView, viewing, visible, project) {
    const radiant = radiantInView(width, height, viewing, visible, project);
    const moved = radiant && drawnRadiant
      ? Math.abs(radiant[0] - drawnRadiant[0]) > 0.1 || Math.abs(radiant[1] - drawnRadiant[1]) > 0.1
      : radiant !== drawnRadiant;
    if (radiant && (moved || resizedView || radiantLayoutChanged)) {
      drawRadiant(width, height, radiant, resizedView);
      drawnRadiant = radiant;
      if (hover) updateCursor();
    } else if (!radiant && drawnRadiant) {
      radiantMarker.hidden = true;
      drawnRadiant = null;
      if (hover) updateCursor();
    }
  }

  return {
    render, hit,
    // Only measure at automatic aim time. Leave the marker clear of the
    // permanent controls without letting transient messages steer the sky.
    framingBounds() {
      const { top, height } = stage.getBoundingClientRect();
      const clearance = 2 * ringRadius();
      const toolbar = header.getBoundingClientRect();
      const metrics = details.getBoundingClientRect();
      return {
        top: toolbar.height ? Math.min(0.5, (toolbar.bottom - top + clearance) / height) : 0,
        bottom: metrics.height ? Math.max(0.5, (metrics.top - top - clearance) / height) : 1,
      };
    },
    hasEditingRoom(point) {
      if (!point) return false;
      // The picker just replaced the toolbar. Measure its actual bounds
      // before ResizeObserver runs and leave a full touch target clear.
      const { width, height } = measureControls();
      return hasRoom(width, height, point[0], point[1], 3 * ringRadius());
    },
    setLabel(text, editable = false) {
      radiantName.textContent = text;
      editRadiant.hidden = !editable;
      radiantLayoutChanged = true;
    },
  };
}
