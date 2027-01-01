import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {validateMonuments, filterMonuments} from '../core.js';

test('Kazakh catalog preserves IDs and supports searches in both languages', async () => {
  globalThis.location = {search: '?lang=kk'};
  const {localizeRecords, translate, language} = await import('../i18n.js?kazakh-test');
  assert.equal(language, 'kk');
  const records = JSON.parse(await readFile(new URL('../data/monuments.json', import.meta.url)));
  const {valid, errors} = validateMonuments(localizeRecords(records));
  assert.deepEqual(errors, []);
  assert.deepEqual(valid.map(item => item.id), records.map(item => item.id));
  assert.deepEqual(valid.map(item => item.placeType), records.map(item => item.placeType));
  assert.equal(translate('Тип места'), 'Орын түрі');
  assert.equal(translate('Могилы и кладбища'), 'Қабірлер мен зираттар');
  const aktobeMuseumIds = records.filter(item => item.kk?.region === 'Ақтөбе облысы' && item.placeType === 'museum').map(item => item.id);
  assert.ok(aktobeMuseumIds.length > 0);
  assert.deepEqual(filterMonuments(valid, 'Ақтөбе', 'Ақтөбе облысы', 'museum').map(item => item.id).sort(), aktobeMuseumIds.sort());
  for (const query of ['Шоптыколь', 'Шөптікөл']) {
    assert.equal(filterMonuments(valid, query, '').length, 1);
  }
  assert.equal(translate('Найдено: 13'), 'Табылды: 13');
  assert.equal(translate('Доски и знаки'), 'Тақталар мен белгілер');
  assert.equal(translate('Автор не указан'), 'Авторы көрсетілмеген');
  const legacy = localizeRecords([{...records[0], kk: undefined}])[0];
  assert.equal(legacy.name, records[0].name);
});
