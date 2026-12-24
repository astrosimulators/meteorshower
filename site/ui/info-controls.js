// SPDX-License-Identifier: AGPL-3.0-only
import { loadDialogResource } from '../resources.js';
import { bindToolbarPopup } from './dialogs.js';
import { creditsPage } from './locale.js';

function readTopics(html) {
  // DOMParser silently closes truncated articles and returns partial topics.
  if (!html.trimEnd().endsWith('</html>')) throw Error('Incomplete reference');
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const article = doc.querySelector('article.credits-content');
  const overview = article?.querySelector('[data-info-overview]');
  if (!overview) throw Error('Credits overview is missing.');
  for (const link of article.querySelectorAll('a[href]')) {
    link.target = '_blank';
    link.rel = 'noopener';
  }

  const sections = [];
  const topics = new Map();
  let section;
  let topic;
  for (const element of article.children) {
    if (element === overview) continue;
    if (element.matches('h2[id], h3[id]')) {
      topic = { id: element.id, title: element.textContent, elements: [element] };
      topics.set(topic.id, topic);
      if (element.tagName === 'H2') {
        section = { topic, children: [] };
        sections.push(section);
      } else {
        section.children.push(topic);
      }
    } else {
      topic.elements.push(element);
      if (element.id) topics.set(element.id, topic);
    }
  }
  return { overview: overview.textContent, sections, topics };
}

export function setupInfoControls({ byId, local, language }) {
  const dialog = byId('info-menu');
  const title = byId('info-menu-title');
  const scroll = dialog.querySelector('[data-touch-scroll]');
  const index = byId('info-index');
  const overview = byId('info-overview');
  const topicList = byId('info-topics');
  const content = byId('info-content');
  const back = byId('info-back');
  const footer = byId('info-footer');
  const fullReference = byId('info-full-reference');
  const status = byId('info-status');
  const retry = byId('info-retry');
  const references = new Map();
  let selectedTopic;
  let visibleLocale;
  let indexPosition;
  let renderRequest = 0;

  function loadReference(locale) {
    if (!references.has(locale)) {
      references.set(locale, loadDialogResource(creditsPage(locale), 'text')
        .then(readTopics)
        .catch(error => {
          references.delete(locale);
          throw error;
        }));
    }
    return references.get(locale);
  }

  function topicButton(topic, label = topic.title) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dialog-option info-topic';
    button.dataset.touchRow = '';
    button.dataset.topic = topic.id;
    button.textContent = label;
    return button;
  }

  function buildIndex(reference) {
    overview.textContent = reference.overview;
    topicList.replaceChildren();
    for (const { topic, children } of reference.sections) {
      if (!children.length) {
        topicList.append(topicButton(topic));
        continue;
      }
      const group = document.createElement('details');
      const label = document.createElement('summary');
      label.className = 'dialog-option info-topic';
      label.textContent = topic.title;
      const links = document.createElement('div');
      links.className = 'info-topic-group';
      links.append(topicButton(topic, local('How the curves are modeled', '活动曲线建模说明')),
        ...children.map(child => topicButton(child)));
      group.append(label, links);
      topicList.append(group);
    }
  }

  function show(reference, locale) {
    const topic = reference.topics.get(selectedTopic);
    status.textContent = '';
    retry.hidden = true;
    index.hidden = Boolean(topic);
    content.hidden = footer.hidden = !topic;
    scroll.scrollTop = 0;
    if (topic) {
      const excerpt = selectedTopic !== topic.id;
      const elements = excerpt
        ? [topic.elements[0], topic.elements.find(element => element.id === selectedTopic)]
        : topic.elements;
      content.replaceChildren(...elements.map(element => element.cloneNode(true)));
      fullReference.hidden = !excerpt;
      fullReference.dataset.topic = topic.id;
      const heading = content.firstElementChild;
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    } else {
      if (visibleLocale !== locale) {
        buildIndex(reference);
        visibleLocale = locale;
      }
      if (indexPosition) {
        scroll.scrollTop = indexPosition.top;
        indexPosition.button.focus({ preventScroll: true });
        indexPosition.button.scrollIntoView({ block: 'nearest' });
      } else {
        title.focus({ preventScroll: true });
      }
    }
  }

  async function render() {
    const id = ++renderRequest;
    const locale = language();
    // Keep the current panel in place while a cached topic is being selected.
    if (!references.has(locale)) {
      status.textContent = local('Loading…', '正在加载…');
      index.hidden = content.hidden = footer.hidden = true;
    }
    retry.hidden = true;
    try {
      const reference = await loadReference(locale);
      if (dialog.open && id === renderRequest) show(reference, locale);
    } catch {
      if (!dialog.open || id !== renderRequest) return;
      status.textContent = local('Couldn’t load science and credits.', '无法加载科学依据与致谢。');
      retry.hidden = false;
    }
  }

  function chooseTopic(topic) {
    selectedTopic = topic;
    render();
  }

  topicList.addEventListener('click', event => {
    const button = event.target.closest('button[data-topic]');
    if (!button) return;
    indexPosition = { button, top: scroll.scrollTop };
    chooseTopic(button.dataset.topic);
  });
  back.addEventListener('click', () => {
    if (selectedTopic && indexPosition) chooseTopic(null);
    else dialog.close();
  });
  byId('info-contents').addEventListener('click', () => chooseTopic(null));
  fullReference.addEventListener('click', () => chooseTopic(fullReference.dataset.topic));
  retry.addEventListener('click', () => {
    title.focus({ preventScroll: true });
    render();
  });

  const open = bindToolbarPopup(byId('open-info'), dialog, trigger => {
    indexPosition = undefined;
    for (const group of topicList.querySelectorAll('details[open]')) group.open = false;
    selectedTopic = trigger.dataset.infoTopic;
    const contextual = Boolean(selectedTopic);
    dialog.toggleAttribute('data-contextual', contextual);
    back.hidden = !contextual;
    index.hidden = content.hidden = footer.hidden = true;
    render();
  });
  byId('stage').addEventListener('click', event => {
    const trigger = event.target.closest('button[data-info-topic]');
    if (trigger?.dataset.infoTopic) open(trigger, trigger.closest('dialog'));
  });
}
