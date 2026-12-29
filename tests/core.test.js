import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {validateMonuments, filterMonuments, createMarkerIndex, debounce, clarificationKeys, pointMarkerStatus} from '../core.js';
const record = (id = 'one') => ({id, name:'Мемориал Славы', region:'г. Алматы', location:'Алматы, парк', coords:[43.259,76.957], description:'Описание', photo:null});

test('bad record does not hide subsequent valid records', () => {
  const result = validateMonuments([record(), {...record('bad'), coords:null}, record('last')]);
  assert.deepEqual(result.valid.map(x => x.id), ['one', 'last']);
  assert.equal(result.errors.length, 1);
});
test('reject duplicate ids, unsafe photos, missing credits, invalid coordinates and URLs', () => {
  const bad = [
    {...record('nan'), coords:[NaN,76]},
    {...record('reversed'), coords:[76.957,43.259]},
    {...record('outside'), coords:[0,0]},
    {...record('image'), photo:'https://elsewhere.example/photo.jpg'},
    {...record('path'), photo:'images/../secret.png'},
    {...record('credit'), photo:'images/photo.jpg'},
    {...record('source'), sources:['javascript:alert(1)']},
  ];
  assert.equal(validateMonuments([record(),record()]).errors.length,1);
  assert.equal(validateMonuments(bad).errors.length,bad.length);
  assert.equal(validateMonuments({}).errors.length,1);
});
test('valid photo metadata is accepted', () => {
  assert.equal(validateMonuments([{...record(),photo:'images/almaty/photo.webp',photoAuthor:'Автор',photoSource:'Личный архив',photoPermission:'Разрешение получено',sources:['https://example.org/history']}]).errors.length,0);
});
test('search is case independent, handles ё and matches all words in any order', () => {
  const {valid} = validateMonuments([{...record(),name:'Герои — всё помним'},record('second')]);
  assert.equal(filterMonuments(valid,'  ВСЕ   Алматы ','').length,1);
  assert.equal(filterMonuments(valid,'славы Алматы','г. Алматы').length,1);
  assert.equal(filterMonuments(valid,'','Другой регион').length,0);
  assert.equal(filterMonuments(valid,'неизвестно','').length,0);
});
test('1000 markers are reused across filtering; popup content stays lazy', () => {
  const records = validateMonuments(Array.from({length:1000},(_,i)=>record(`m-${i}`))).valid;
  let created = 0;
  let photos = 0;
  const visible = new Set();
  const index = createMarkerIndex({addLayer:x=>visible.add(x),removeLayer:x=>visible.delete(x)}, item => {
    created++;
    return {id:item.id, open:()=>{photos++;}};
  });
  index.sync(records);
  index.sync(records.slice(0,10));
  assert.equal(visible.size,10);
  index.sync(records);
  assert.equal(created,1000);
  assert.equal(photos,0);
  index.get('m-1').open();
  assert.equal(photos,1);
  index.sync([]);
  assert.equal(visible.size,0);
});
test('rapid search inputs cause only one callback; pending work can be cancelled', async () => {
  const calls=[];
  const fn=debounce(value=>calls.push(value),15);
  fn('а');fn('ал');fn('алм');
  await wait(40);
  assert.deepEqual(calls,['алм']);
  fn('cancel');fn.cancel();
  await wait(40);
  assert.deepEqual(calls,['алм']);
});

test('publication validation requires complete bilingual fields before deployment', () => {
  const complete={...record(),address:'РК, Алматы',source:'Архив',
    kk:{name:'Ескерткіш',region:'Алматы',location:'Алматы',description:'Тарихы',address:'ҚР, Алматы',source:'Мұрағат'}};
  const strict={requireTranslations:true};
  assert.deepEqual(validateMonuments([complete],strict).errors,[]);
  for(const field of ['name','region','location','description','address','source']){
    assert.equal(validateMonuments([{...complete,kk:{...complete.kk,[field]:' '}}],strict).errors.length,1);
  }
  assert.equal(validateMonuments([{...complete,address:''}],strict).errors.length,1);
  assert.equal(validateMonuments([{...complete,kk:undefined}],strict).errors.length,1);
});

test('Facebook validation rejects unsafe or incomplete URLs and invalid dimensions', () => {
  const good='https://www.facebook.com/permalink.php?story_fbid=post&id=123';
  assert.deepEqual(validateMonuments([{...record(),facebookPost:good,facebookPostHeight:702}]).errors,[]);
  assert.deepEqual(validateMonuments([{...record(),facebookPost:'https://www.facebook.com/photo.php?fbid=123'}]).errors,[]);
  for(const url of ['http://www.facebook.com/photo.php?fbid=123','https://evil.example/photo.php?fbid=123',
    'https://www.facebook.com/plugins/post.php','https://www.facebook.com/permalink.php?story_fbid=post',
    'https://user:secret@www.facebook.com/photo.php?fbid=123','not a URL']){
    assert.equal(validateMonuments([{...record(),facebookPost:url}]).errors.length,1);
  }
  for(const height of [0,249,2001,646.5,'702']){
    assert.equal(validateMonuments([{...record(),facebookPost:good,facebookPostHeight:height}]).errors.length,1);
  }
  assert.equal(validateMonuments([{...record(),facebookPostHeight:702}]).errors.length,1);
});

test('place type narrows the existing region and text search without changing the all-types view', () => {
  const {valid} = validateMonuments([
    {...record('obelisk'), placeType: 'memorial'},
    {...record('plaque'), name: 'Доска Славы', placeType: 'plaque'},
    {...record('other-region'), name: 'Доска Славы', region: 'Астана', placeType: 'plaque'},
    {...record('other-name'), name: 'Доска памяти', placeType: 'plaque'},
  ], {requirePlaceType: true});
  assert.deepEqual(filterMonuments(valid, 'Славы', 'г. Алматы', '').map(x=>x.id), ['obelisk','plaque']);
  assert.deepEqual(filterMonuments(valid, 'Славы', 'г. Алматы', 'plaque').map(x=>x.id), ['plaque']);
  assert.deepEqual(filterMonuments(valid, 'Славы', 'г. Алматы', 'museum'), []);
});

test('publication requires one known place type and does not accept inherited keys', () => {
  const settings={requirePlaceType:true};
  for(const placeType of [undefined, null, ['plaque'], 'made-up', 'constructor']) {
    assert.equal(validateMonuments([{...record(),placeType}],settings).errors.length, 1);
  }
  assert.equal(validateMonuments([{...record(),placeType:'historic'}],settings).errors.length, 0);
});

// Missing review data must never imply a card is fully checked.
test('four marker statuses and shared-point aggregation', () => {
  const checked = {photo:null, clarifications:[]};
  const checkedPhoto = {...checked, photo:'images/photo.jpg'};
  const pending = {...checked, clarifications:['location']};
  const pendingPhoto = {...pending, photo:'images/photo.jpg'};
  assert.deepEqual([checked,checkedPhoto,pending,pendingPhoto].map(item=>pointMarkerStatus([item])), [
    {hasPhoto:false,needsClarification:false},{hasPhoto:true,needsClarification:false},
    {hasPhoto:false,needsClarification:true},{hasPhoto:true,needsClarification:true},
  ]);
  assert.deepEqual(pointMarkerStatus([checkedPhoto,pending]), {hasPhoto:true,needsClarification:true});
  assert.deepEqual(pointMarkerStatus([checkedPhoto]), {hasPhoto:true,needsClarification:false});
  assert.deepEqual(clarificationKeys({}), ['review']);
});
test('clarifications must be distinct known values', () => {
  assert.equal(validateMonuments([{...record(),clarifications:[]}]).valid.length,1);
  assert.equal(validateMonuments([{...record(),clarifications:['installation','location']}]).valid.length,1);
  for (const clarifications of ['location', ['unknown'], ['location','location'], [null]]) {
    assert.equal(validateMonuments([{...record(),clarifications}]).errors.length,1);
  }
});
