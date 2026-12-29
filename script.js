import {translate, localizeRecords, initializeLanguage, language} from './i18n.js';
initializeLanguage();
import {config} from './config.js';
import {PLACE_TYPES, validateMonuments, filterMonuments, debounce, createMarkerIndex, CLARIFICATION_LABELS, clarificationKeys, pointMarkerStatus} from './core.js';

const search = document.querySelector('#search');
const region = document.querySelector('#region');
const placeType = document.querySelector('#place-type');
const results = document.querySelector('#results');
const mapStatus = document.querySelector('#map-status');
const dataStatus = document.querySelector('#data-status');
const count = document.querySelector('#result-count');
const typeCounts = document.querySelector('#type-counts');
const shortTypeLabels = {
  memorial: 'Мемориалы',
  personal: 'Именные памятники',
  plaque: 'Доски и знаки',
  burial: 'Захоронения',
  historic: 'Исторические места',
  museum: 'Музеи',
};
const reset = document.querySelector('#reset-view');
const more = document.querySelector('#show-more');
const retry = document.querySelector('#retry-data');
const detailOverlay = document.querySelector('#monument-overlay');
const detailPanel = document.querySelector('#monument-panel');
const detailBody = document.querySelector('#monument-detail');
const closeDetail = document.querySelector('#close-monument');
let detailTrigger;
const publicationUpdates = new WeakMap();

function resizePublications() {
  document.querySelectorAll('.facebook-publication[open]').forEach(publication => {
    publicationUpdates.get(publication)?.();
  });
}
let map;
let markerIndex;
let updatePointIcons = () => {};
let visiblePoints = new Map();
let allPoints = new Map();
let monuments = [];
let filtered = [];
let displayed = 0;
const L = window.L;

function node(tag, text = '', className = '') {
  const el = document.createElement(tag);
  el.textContent = translate(text);
  if (className) el.className = className;
  return el;
}

function message(el, text) {
  el.textContent = translate(text);
  el.hidden = !text;
}

function externalLink(label, href) {
  const a = node('a', label);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
}

function photoPlaceholder() {
  return node('div', 'Фотография пока не добавлена', 'photo-placeholder');
}

// The same complete archive card works in the full-page dialog and map-free fallback.
function metaEntry(label, value) {
  const row = node('div', '', 'monument-meta-row');
  row.append(node('dt', label), node('dd', value));
  return row;
}

function content(item, isDialog = false) {
  const box = node('article', '', 'monument-popup');
  const heading = node('div', '', 'monument-heading');
  const title = node('h3', item.name);
  if (isDialog) title.id = 'monument-title';
  heading.append(title);
  const colocated = monuments.filter(other => other.coords[0] === item.coords[0] && other.coords[1] === item.coords[1]);
  if (colocated.length > 1) {
    const choices = node('div', '', 'colocated-monuments');
    for (const other of colocated) {
      const button = node('button', other.name);
      button.type = 'button';
      button.disabled = other.id === item.id;
      button.addEventListener('click', () => showMonument(other));
      choices.append(button);
    }
    heading.append(choices);
  }

  const media = node('figure', '', 'monument-media');
  if (item.photo) {
    const img = node('img');
    img.alt = translate(`Фотография памятника: ${item.name}`);
    img.decoding = 'async';
    img.addEventListener('load', () => {
      if (!isDialog || !detailBody.contains(img)) return;
      const ratio = img.naturalWidth / img.naturalHeight;
      detailPanel.dataset.orientation = ratio < 0.9 ? 'portrait' : ratio > 1.1 ? 'landscape' : 'square';
    });
    img.addEventListener('error', () => {
      img.replaceWith(node('div', 'Не удалось загрузить фотографию', 'photo-placeholder'));
      if (isDialog && !detailOverlay.hidden) detailPanel.dataset.orientation = 'none';
    }, {once: true});
    img.src = item.photo;
    media.append(img);
  } else {
    media.append(photoPlaceholder());
  }

  const info = node('div', '', 'monument-info');
  const clarificationList = clarificationKeys(item);
  if (clarificationList.length) {
    const notice = node('aside', '', 'clarification-notice');
    notice.append(node('h4', 'Требуется уточнить'));
    const list = node('ul');
    for (const key of clarificationList) list.append(node('li', CLARIFICATION_LABELS[key]));
    notice.append(list);
    info.append(notice);
  }
  info.append(node('h4', 'История'), node('p', item.description, 'monument-description'));
  if (item.facebookPost) {
    let postUrl;
    try {
      const parsed = new URL(item.facebookPost);
      if (parsed.protocol === 'https:' && parsed.hostname === 'www.facebook.com') postUrl = parsed.href;
    } catch {}
    if (postUrl) {
      const publication = node('details', '', 'facebook-publication');
      publication.append(node('summary', 'Читать публикацию Facebook'));
      const frame = node('iframe');
      frame.title = translate('Публикация о памятнике в Facebook');
      frame.height = String(Number.isInteger(item.facebookPostHeight) && item.facebookPostHeight >= 250 && item.facebookPostHeight <= 2000 ? item.facebookPostHeight : 250);
      frame.loading = 'lazy';
      frame.allowFullscreen = true;
      frame.allow = 'encrypted-media; picture-in-picture; web-share';
      publication.append(frame, externalLink('Открыть публикацию в Facebook ↗', postUrl));
      let loadedWidth = 0;
      const updateFrame = () => {
        if (!publication.open) return;
        const width = Math.min(500, Math.max(220, Math.floor(publication.clientWidth)));
        const preferredHeight = Number(item.facebookPostHeight) || 250;
        frame.height = String(Math.min(preferredHeight, Math.max(250, Math.floor(window.innerHeight * 0.75))));
        if (width === loadedWidth) return;
        const embedUrl = new URL('https://www.facebook.com/plugins/post.php');
        embedUrl.searchParams.set('href', postUrl);
        embedUrl.searchParams.set('show_text', 'true');
        embedUrl.searchParams.set('width', String(width));
        frame.width = String(width);
        frame.src = embedUrl.href;
        loadedWidth = width;
      };
      publicationUpdates.set(publication, updateFrame);
      publication.addEventListener('toggle', updateFrame);
      info.append(publication);
    }
  }
  const metadata = node('dl', '', 'monument-meta');
  const sourceRow = node('div', '', 'monument-meta-row');
  const sourceValue = node('dd', item.source || item.photoSource || 'Не указан');
  (item.sources ?? []).forEach((url, index) => {
    const link = externalLink(`Источник ${index + 1} ↗`, url);
    sourceValue.append(node('br'), link);
  });
  sourceRow.append(node('dt', 'Источник'), sourceValue);
  const [lat, lon] = item.coords;
  const coordinates = node('div', '', 'monument-meta-row');
  const coordinateValue = node('dd');
  coordinateValue.append(externalLink(
    `${lat.toFixed(6)}, ${lon.toFixed(6)}`,
    `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`,
  ));
  coordinates.append(node('dt', 'Координаты'), coordinateValue);
  metadata.append(sourceRow, metaEntry('Адрес', item.address || `${item.region}, ${item.location}`), coordinates);
  info.append(metadata);
  box.append(heading, media, info);
  return box;
}

function hideDetails(restoreFocus = false, clearHash = false) {
  if (detailOverlay.hidden) return;
  detailOverlay.hidden = true;
  if (clearHash && monuments.some(item => `#${item.id}` === location.hash)) {
    history.replaceState(null, '', '#atlas');
  }
  document.body.classList.remove('dialog-open');
  for (const element of [document.querySelector('header'), document.querySelector('main'), document.querySelector('footer')]) {
    if (element) element.inert = false;
  }
  if (restoreFocus) {
    const target = detailTrigger?.isConnected && !detailPanel.contains(detailTrigger) ? detailTrigger : search;
    target.focus({preventScroll: true});
  }
}

function trackMonument(item) {
  window.gtag?.('event', 'view_monument', {
    monument_id: item.id,
    monument_name: item.name,
    settlement: item.location.split(',')[0].trim(),
  });
}

function showPanel(body, orientation = 'none') {
  if (detailOverlay.hidden) detailTrigger = document.activeElement;
  detailPanel.dataset.orientation = orientation;
  detailBody.replaceChildren(body);
  detailOverlay.hidden = false;
  document.body.classList.add('dialog-open');
  for (const element of [document.querySelector('header'), document.querySelector('main'), document.querySelector('footer')]) {
    if (element) element.inert = true;
  }
  closeDetail.focus({preventScroll: true});
}

function showDetails(item, sharedPoint) {
  const body = content(item, true);
  if (sharedPoint) {
    const back = node('button', 'К списку памятников на этой точке', 'point-choice-back');
    back.type = 'button';
    back.addEventListener('click', () => showPointChoices(sharedPoint));
    body.append(back);
  }
  showPanel(body);
  trackMonument(item);
}

function showPointChoices(point) {
  history.replaceState(null, '', '#atlas');
  const body = node('section', '', 'point-choices');
  const title = node('h3', 'Памятники на этой точке');
  title.id = 'monument-title';
  body.append(title, node('p', point.location.split(',')[0].trim()));
  for (const item of point.items) {
    const button = node('button', item.name, 'point-choice');
    if (clarificationKeys(item).length) button.append(node('span', ' · Требуется уточнить', 'point-clarification-label'));
    button.type = 'button';
    button.addEventListener('click', () => {
      history.replaceState(null, '', `#${item.id}`);
      showDetails(item, point);
    });
    body.append(button);
  }
  showPanel(body, 'choices');
}

function groupMapPoints(records) {
  const points = new Map();
  for (const item of records) {
    const id = item.coords.join(',');
    if (!points.has(id)) points.set(id, {id, coords: item.coords, location: item.location, items: []});
    points.get(id).items.push(item);
  }
  return points;
}

function initialZoom() {
  map.setMinZoom(2);
  return map.getBoundsZoom(config.bounds, false, [28, 28]);
}

function overview() {
  if (!map) return;
  hideDetails();
  map.setMinZoom(initialZoom());
  map.fitBounds(config.bounds, {padding: [14, 14], animate: false});
}

function showMonument(item, updateHash = true) {
  if (updateHash) history.replaceState(null, '', `#${item.id}`);
  if (map) map.setView(item.coords, config.detailZoom, {animate: false});
  showDetails(item);
}

function setupMap() {
  if (!L) {
    message(mapStatus, 'Не удалось загрузить карту. Откройте описание памятника в каталоге.');
    document.querySelector('#map').hidden = true;
    reset.disabled = true;
    return;
  }
  map = L.map('map', {
    center: [48.0196, 66.9237], zoom: 4, minZoom: 2, maxZoom: config.maxZoom,
    scrollWheelZoom: true, maxBounds: config.bounds, maxBoundsViscosity: 1,
  });
  const tiles = L.tileLayer(config.tileUrl, {maxZoom: config.maxZoom, attribution: config.attribution});
  let tileErrors = 0;
  tiles.on('loading', () => { tileErrors = 0; });
  tiles.on('tileerror', () => {
    tileErrors++;
    message(mapStatus, 'Часть карты не загрузилась. Каталог доступен; точку можно открыть в OpenStreetMap из карточки.');
  });
  tiles.on('load', () => { if (!tileErrors) message(mapStatus, ''); });
  tiles.addTo(map);
  const layer = L.layerGroup().addTo(map);
  const starSvg = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" fill="#b32d35" stroke="#d7b474" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  const photoSvg = '<svg class="marker-photo-badge" width="10" height="9" viewBox="0 0 12 10" aria-hidden="true"><rect x=".7" y=".7" width="10.6" height="8.6" rx="1.5" fill="#fffdf6" stroke="#703038" stroke-width="1.2"/><circle cx="8.6" cy="3" r="1" fill="#703038"/><path d="M1.8 8L4.5 4.5L6.4 6.5L7.5 5.3L10.2 8Z" fill="#703038"/></svg>';
  const questionSvg = '<svg class="marker-question-badge" width="10" height="10" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="5.2" fill="#fffdf6" stroke="#703038" stroke-width="1.2"/><path d="M4.3 4.3a1.7 1.7 0 0 1 3.4 0c0 1-1.7 1.6-1.7 2.6" fill="none" stroke="#703038" stroke-width="1.25" stroke-linecap="round"/><circle cx="6" cy="9" r=".75" fill="#703038"/></svg>';
  const starIcon = (hasPhoto, needsClarification) => L.divIcon({
    className: 'star-icon-container', iconSize: [24, 24], iconAnchor: [12, 12], popupAnchor: [0, -9],
    html: starSvg + (hasPhoto ? photoSvg : '') + (needsClarification ? questionSvg : ''),
  });
  const icons = [starIcon(false, false), starIcon(true, false), starIcon(false, true), starIcon(true, true)];
  const iconState = new WeakMap();
  const markerState = point => {
    const {hasPhoto, needsClarification} = pointMarkerStatus(point.items);
    return Number(hasPhoto) + 2 * Number(needsClarification);
  };
  updatePointIcons = points => {
    for (const point of points) {
      const marker = markerIndex.get(point.id);
      const state = markerState(point);
      if (marker && iconState.get(marker) !== state) {
        marker.setIcon(icons[state]);
        iconState.set(marker, state);
      }
    }
  };
  const updateSettlementLabels = () => {
    document.querySelector('#map').classList.toggle('show-settlement-labels', map.getZoom() >= 10);
  };
  map.on('zoomend', updateSettlementLabels);
  markerIndex = createMarkerIndex(layer, point => {
    const sharing = allPoints.get(point.id);
    const label = sharing.items.length === 1
      ? sharing.items[0].name
      : `${sharing.location.split(',')[0].trim()}: ${translate('Памятники на этой точке')}`;
    const state = markerState(point);
    const marker = L.marker(point.coords, {icon: icons[state], title: label, alt: label});
    iconState.set(marker, state);
    marker.bindTooltip(node('span', point.location.split(',')[0].trim()), {
      permanent: true, direction: 'right', offset: [10, 0],
      className: 'settlement-label', interactive: false,
    });
    marker.on('click', () => {
      const current = visiblePoints.get(point.id);
      if (!current) return;
      if (current.items.length > 1) {
        showPointChoices(current);
      } else {
        const [item] = current.items;
        history.replaceState(null, '', `#${item.id}`);
        showDetails(item);
      }
    });
    return marker;
  });
  overview();
  updateSettlementLabels();
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => map.invalidateSize({pan: false, debounceMoveend: true}))
      .observe(document.querySelector('#map-stage'));
  }
  map.on('resize', () => {
    map.setMinZoom(initialZoom());
    map.panInsideBounds(config.bounds, {animate: false});
  });
}

function appendPage() {
  // The catalog is only a fallback when the map cannot load.
  if (map) { more.hidden = true; return; }
  const next = filtered.slice(displayed, displayed + config.pageSize);
  next.forEach(item => {
    const article = node('article', '', 'result-card');
    article.append(node('h3', item.name), node('p', item.location));
    if (map) {
      const button = node('button', 'Показать на карте →');
      button.type = 'button';
      button.addEventListener('click', () => showMonument(item));
      article.append(button);
    } else {
      const details = node('details');
      details.append(node('summary', 'Открыть описание'));
      details.addEventListener('toggle', () => {
        if (details.open) trackMonument(item);
        if (details.open && !details.dataset.loaded) {
          details.append(content(item));
          details.dataset.loaded = 'true';
        }
      });
      article.append(details);
    }
    results.append(article);
  });
  displayed += next.length;
  more.hidden = displayed >= filtered.length;
  more.textContent = translate(`Показать ещё (${Math.min(config.pageSize, filtered.length - displayed)})`);
}

const typeCounters = Object.entries(PLACE_TYPES).map(([key, label]) => {
  const stat = node('div', '', 'type-count');
  stat.dataset.placeType = key;
  const term = node('dt', shortTypeLabels[key] ?? label);
  term.title = translate(label);
  term.setAttribute('aria-label', translate(label));
  const value = node('dd', '0');
  stat.append(term, value);
  typeCounts.append(stat);
  return {key, value, stat};
});

function render() {
  const matches = filterMonuments(monuments, search.value, region.value);
  const selectedType = placeType.value;
  const totals = Object.create(null);
  filtered = selectedType ? [] : matches;
  for (const item of matches) {
    totals[item.placeType] = (totals[item.placeType] ?? 0) + 1;
    if (selectedType && item.placeType === selectedType) filtered.push(item);
  }
  for (const {key, value, stat} of typeCounters) {
    value.textContent = String(totals[key] ?? 0);
    stat.classList.toggle('is-selected', selectedType === key);
  }
  typeCounts.hidden = false;
  if (map) {
    hideDetails();
    visiblePoints = groupMapPoints(filtered);
    const points = [...visiblePoints.values()];
    markerIndex.sync(points);
    updatePointIcons(points);
  }
  const selectedId = location.hash.slice(1);
  if (monuments.some(item => item.id === selectedId) && !filtered.some(item => item.id === selectedId)) {
    history.replaceState(null, '', '#atlas');
  }
  results.hidden = Boolean(map) && filtered.length > 0;
  results.replaceChildren();
  results.scrollTop = 0;
  displayed = 0;
  count.textContent = translate(`Найдено: ${filtered.length}`);
  if (!filtered.length) results.append(node('p', monuments.length ? 'Ничего не найдено. Измените запрос или фильтры.' : 'В каталоге пока нет доступных записей.', 'muted'));
  appendPage();
}

function openHash() {
  const item = monuments.find(record => `#${record.id}` === location.hash);
  if (!item) return;
  delayedRender.cancel();
  search.value = '';
  region.value = '';
  placeType.value = '';
  render();
  showMonument(item, false);
}

async function loadCatalog() {
  retry.hidden = true;
  search.disabled = region.disabled = placeType.disabled = true;
  typeCounts.hidden = true;
  count.textContent = translate('Загрузка каталога…');
  try {
    const response = await fetch(config.dataUrl, {signal: AbortSignal.timeout(15000)});
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const {valid, errors} = validateMonuments(localizeRecords(await response.json()));
    monuments = valid;
    allPoints = groupMapPoints(valid);
    message(dataStatus, errors.length ? `Не удалось показать некоторые записи (${errors.length}). Остальной каталог доступен.` : '');
    if (errors.length) console.warn('Ошибки каталога:', errors);
    if (errors.length && !valid.length) retry.hidden = false;
    region.replaceChildren(new Option(translate('Все регионы'), ''));
    [...new Set(valid.map(item => item.region))].sort((a, b) => a.localeCompare(b, language))
      .forEach(value => region.append(new Option(value, value)));
    placeType.replaceChildren(new Option(translate('Все типы'), ''));
    Object.entries(PLACE_TYPES)
      .forEach(([value, label]) => placeType.append(new Option(translate(label), value)));
    render();
    openHash();
  } catch (error) {
    console.error('Не удалось загрузить каталог:', error);
    count.textContent = translate('Каталог недоступен');
    message(dataStatus, 'Не удалось загрузить список памятников. Проверьте соединение и повторите попытку.');
    retry.hidden = false;
  } finally {
    search.disabled = region.disabled = placeType.disabled = false;
  }
}

closeDetail.addEventListener('click', () => hideDetails(true, true));
detailOverlay.addEventListener('click', event => {
  if (event.target === detailOverlay) hideDetails(true, true);
});
document.addEventListener('keydown', event => {
  if (detailOverlay.hidden) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    hideDetails(true, true);
  }
  if (event.key === 'Tab') {
    const focusable = [...detailPanel.querySelectorAll('a[href], button:not([disabled]), summary, iframe, [tabindex="0"]')]
      .filter(element => element.getClientRects().length > 0);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});
document.addEventListener('focusin', event => {
  if (!detailOverlay.hidden && !detailPanel.contains(event.target)) closeDetail.focus({preventScroll: true});
});
const delayedPublicationResize = debounce(resizePublications, 180);
window.addEventListener('resize', delayedPublicationResize);
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(delayedPublicationResize).observe(detailPanel);
}
const delayedRender = debounce(render, config.searchDelay);
search.addEventListener('input', delayedRender);
search.addEventListener('keydown', event => {
  if (event.key === 'Enter' && map) {
    event.preventDefault();
    delayedRender.cancel();
    render();
    if (filtered.length) showMonument(filtered[0]);
  }
});
for (const field of [region, placeType]) {
  field.addEventListener('change', () => { delayedRender.cancel(); render(); });
}
more.addEventListener('click', appendPage);
retry.addEventListener('click', loadCatalog);
reset.addEventListener('click', () => { overview(); history.replaceState(null, '', '#atlas'); });
window.addEventListener('hashchange', openHash);
document.querySelector('a[href="https://wa.me/77053211545"]')?.addEventListener('click', () => {
  window.gtag?.('event', 'contact_whatsapp', {contact_method: 'WhatsApp'});
});
setupMap();
loadCatalog();
