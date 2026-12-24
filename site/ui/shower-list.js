// SPDX-License-Identifier: AGPL-3.0-only

// One scroll surface owns the category position. Browsing never changes
// the active shower, which is marked separately on its preset button.
export function setupShowerList(list, shortcuts, groups, local) {
  const sections = list.children;
  const buttons = shortcuts.children;
  let position;

  function updateShortcut() {
    const { scrollTop, clientHeight, scrollHeight } = list;
    // The final section can be shorter than the available space. It should
    // still become current when the visitor reaches the bottom.
    const atEnd = scrollTop > 0 && scrollTop + clientHeight >= scrollHeight - 1;
    const line = scrollTop + clientHeight / 3;
    let index = sections.length - 1;
    while (!atEnd && index > 0 && sections[index].offsetTop > line) index--;

    // Only a manual scroll replaces the landmark set by reveal().
    if (scrollTop !== position.top) {
      const section = sections[index];
      // A reader at either edge expects to see that same edge on rotation.
      if (scrollTop <= 0) position.target = sections[0];
      else if (atEnd) position.target = section.lastElementChild;
      else {
        const row = Array.from(section.children).findLast(item => item.offsetTop <= line);
        position.target = row?.matches('button') ? row : section;
      }
      position.top = scrollTop;
    }
    const current = shortcuts.querySelector('[aria-current]');
    if (current === buttons[index]) return;
    current?.removeAttribute('aria-current');
    buttons[index].setAttribute('aria-current', 'location');
  }

  // Anchor shortcuts at their heading, and presets near the middle of the
  // list. Use whole rows where possible, even when names wrap to two lines.
  function reveal(target = sections[0]) {
    const { clientWidth, clientHeight } = list;
    const inset = sections[0].offsetTop;
    let top = target.offsetTop - inset;
    if (target.matches('button')) {
      const center = target.offsetTop + target.offsetHeight / 2;
      const start = center - clientHeight / 2;
      const rows = Array.from(target.parentElement.children);
      const first = rows.find(row => row.offsetTop + row.offsetHeight / 2 >= start + inset) ?? target;
      const minimum = target.offsetTop + target.offsetHeight - clientHeight;
      top = Math.max(minimum, Math.min(first.offsetTop - inset, target.offsetTop));
    }
    list.scrollTop = top;
    position = { target, top: list.scrollTop, width: clientWidth, height: clientHeight };
    updateShortcut();
  }

  // Reflow changes row heights on rotation. Restore the shortcut destination
  // or the row the visitor was reading before the list changed size.
  function updatePosition() {
    if (!list.clientHeight || !position) return;
    if (list.clientWidth !== position.width || list.clientHeight !== position.height) {
      reveal(position.target);
    } else {
      updateShortcut();
    }
  }

  list.addEventListener('scroll', updatePosition, { passive: true });
  new ResizeObserver(updatePosition).observe(list);

  shortcuts.addEventListener('keydown', event => {
    const index = Array.from(buttons).indexOf(event.target);
    const count = buttons.length;
    const target = {
      Home: 0, End: count - 1,
      ArrowLeft: (index + count - 1) % count,
      ArrowRight: (index + 1) % count,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    buttons[target].focus({ preventScroll: true });
    reveal(sections[target]);
  });

  function render(createOption) {
    position = undefined;
    shortcuts.replaceChildren();
    list.replaceChildren();
    for (const [index, group] of groups.entries()) {
      const section = document.createElement('section');
      section.id = 'shower-category-' + index;
      const heading = document.createElement('h3');
      heading.id = section.id + '-heading';
      heading.textContent = local(group.label, group.labelZh);
      section.setAttribute('aria-labelledby', heading.id);
      section.append(heading);
      for (const [id, preset] of Object.entries(group.presets)) section.append(createOption(id, preset));
      list.append(section);

      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-controls', section.id);
      button.textContent = local(group.shortLabel, group.shortLabelZh);
      button.addEventListener('click', event => {
        reveal(section);
        // Keyboard and assistive activation should let the visitor continue
        // from the destination, without tabbing past the earlier sections.
        if (event.detail === 0) section.querySelector('button').focus({ preventScroll: true });
      });
      shortcuts.append(button);
    }
  }

  return { render, reveal };
}
