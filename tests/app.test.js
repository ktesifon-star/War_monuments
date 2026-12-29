import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';

let sequence = 0;
function fixture({records, leaflet = true, fail = false}) {
  const stats = {images:0, markers:0, views:[], requests:0};
  const elements = new Map();
  class Element {
    constructor(tag) { this.tagName=tag;this.children=[];this.events={};this.dataset={};this.value='';this.classList={toggle:(name,on)=>{this[name]=on;},add:name=>{this[name]=true;},remove:name=>{this[name]=false;}}; }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children=children; }
    addEventListener(name, callback) { this.events[name]=callback; }
    setAttribute(name, value) { this[name]=value; }
    focus() { document.activeElement=this; }
    contains(element) { return this.children.includes(element) || this.children.some(child=>child.contains?.(element)); }
    scrollIntoView() {}
    set src(value) { stats.images++;this.url=value; }
    replaceWith() {}
  }
  const map = {
    zoom:4, events:{}, getZoom(){return this.zoom;}, setMinZoom(){}, getBoundsZoom(){return 4;}, fitBounds(){this.zoom=4;this.events.zoomend?.();}, closePopup(){}, on(name,fn){this.events[name]=fn;}, panInsideBounds(){},
    setView(coords,zoom){stats.views.push({coords,zoom});},
  };
  const markerObjects=[];
  const L = {
    map(id, options){stats.options=options;return map;},
    tileLayer(){return {on(){},addTo(){}};},
    layerGroup(){return {addTo(){return this;},addLayer(){},removeLayer(){}};},
    divIcon(options){stats.icon=options;return options;},
    marker(coords, options){
      stats.markers++;
      const marker={events:{},options:{...options},setIcon(icon){this.options.icon=icon;},bindTooltip(content,options){this.tooltip={content,options};return this;},on(name,fn){this.events[name]=fn;},openPopup(){throw Error('Leaflet popup must not be used');}};
      markerObjects.push(marker);
      return marker;
    },
  };
  globalThis.document={body:new Element('body'),events:{},addEventListener(name,fn){this.events[name]=fn;},querySelector(selector){if(!elements.has(selector))elements.set(selector,new Element('div'));return elements.get(selector);},createElement:tag=>new Element(tag)};
  globalThis.Option=class extends Element {constructor(text,value){super('option');this.textContent=text;this.value=value;}};
  globalThis.window={L:leaflet?L:undefined,addEventListener(){}};
  globalThis.location={hash:''};
  globalThis.history={replaceState(a,b,hash){location.hash=hash;}};
  globalThis.fetch=async()=>{stats.requests++;if(fail && stats.requests===1)throw Error('offline');return {ok:true,json:async()=>records};};
  return {stats,elements,markerObjects,map};
}
const record=i=>({id:`m-${i}`,name:`Мемориал ${i}`,region:'Алматы',location:'Алматы',coords:[43.259,76.957],description:'Описание',photo:'images/photo.jpg',photoAuthor:'Автор',photoSource:'Архив',photoPermission:'Разрешено',clarifications:[]});
async function start(options) {
  const f=fixture(options);
  await import(`../script.js?test=${sequence++}`);
  await wait(0);
  return f;
}

test('app loads 65 markers once, pages cards, lazily opens photo and preserves reset/filter behavior',async()=>{
  const {stats,elements,markerObjects}=await start({records:Array.from({length:65},(_,i)=>({...record(i),coords:[43.259+i/1000,76.957]}))});
  assert.equal(stats.markers,65);
  assert.equal(stats.images,0);
  assert.equal(elements.get('#results').hidden,true);
  assert.equal(elements.get('#results').children.length,0);
  assert.equal(elements.get('#show-more').hidden,true);
  markerObjects[0].events.click();
  assert.equal(elements.get('#monument-overlay').hidden,false);
  assert.equal(elements.get('#monument-detail').children.length,1);
  elements.get('#close-monument').events.click();
  assert.equal(elements.get('#monument-overlay').hidden,true);
  assert.equal(location.hash,'#atlas');
  assert.equal(stats.images,1);
  elements.get('#search').value='Мемориал 64';
  elements.get('#search').events.input();
  await wait(220);
  assert.equal(elements.get('#results').hidden,true);
  assert.equal(stats.markers,65);
  assert.equal(stats.images,1);
  elements.get('#search').events.keydown({key:'Enter',preventDefault(){}});
  assert.equal(stats.views.at(-1).zoom,14);
  assert.equal(elements.get('#monument-overlay').hidden,false);
  elements.get('#reset-view').events.click();
  assert.equal(elements.get('#search').value,'Мемориал 64');
  assert.equal(stats.options.scrollWheelZoom,true);
  assert.equal(stats.options.maxBoundsViscosity,1);
  assert(stats.icon.html.includes('width="18"'));
});
test('without Leaflet the catalog still opens details and loads photos only on expansion',async()=>{
  const {stats,elements}=await start({records:[record(1)],leaflet:false});
  assert.equal(elements.get('#map').hidden,true);
  assert.equal(stats.images,0);
  const details=elements.get('#results').children[0].children[2];
  details.open=true;details.events.toggle();
  details.events.toggle();
  assert.equal(stats.images,1);
});
test('JSON fetch failure exposes retry and recovers without a page reload',async()=>{
  const {stats,elements}=await start({records:[record(1)],fail:true});
  assert.equal(elements.get('#retry-data').hidden,false);
  await elements.get('#retry-data').events.click();
  assert.equal(stats.requests,2);
  assert.equal(elements.get('#results').hidden,true);
  assert.equal(elements.get('#data-status').hidden,true);
});
test('invalid coordinates are skipped and valid records after them still appear',async()=>{
  const {stats,elements}=await start({records:[record(1),{...record(2),coords:null},{...record(3),coords:[43.26,76.957]}]});
  assert.equal(stats.markers,2);
  assert.equal(elements.get('#result-count').textContent,'Найдено: 2');
  assert.equal(elements.get('#data-status').hidden,false);
});

test('settlement labels follow zoom threshold and omit address details',async()=>{
  const {map,elements,markerObjects}=await start({records:[{...record(1),location:'с. Ставрополка, центр села'}]});
  assert.equal(markerObjects[0].tooltip.content.textContent,'с. Ставрополка');
  assert.equal(markerObjects[0].tooltip.options.permanent,true);
  assert.equal(elements.get('#map')['show-settlement-labels'],false);
  map.zoom=10;map.events.zoomend();
  assert.equal(elements.get('#map')['show-settlement-labels'],true);
  map.zoom=9;map.events.zoomend();
  assert.equal(elements.get('#map')['show-settlement-labels'],false);
});

test('analytics tracks card opens and WhatsApp without blocking navigation',async()=>{
  const {elements,markerObjects}=await start({records:[record(1)]});
  const events=[];
  window.gtag=(...args)=>events.push(args);
  markerObjects[0].events.click();
  assert.equal(events.length,1);
  assert.equal(events[0][1],'view_monument');
  assert.equal(events[0][2].monument_id,'m-1');
  elements.get('a[href="https://wa.me/77053211545"]').events.click();
  assert.equal(events[1][1],'contact_whatsapp');
  delete window.gtag;
  assert.doesNotThrow(()=>markerObjects[0].events.click());
  assert.doesNotThrow(()=>elements.get('a[href="https://wa.me/77053211545"]').events.click());
});


test('full-page dialog shows only requested fields and adapts to original image orientation',async()=>{
  const {elements,markerObjects}=await start({records:[record(1)]});
  markerObjects[0].events.click();
  const dialog=elements.get('#monument-panel');
  const article=elements.get('#monument-detail').children[0];
  assert.equal(article.children[0].children[0].id,'monument-title');
  assert.equal(article.children[0].children.length,1);
  const image=article.children[1].children[0];
  image.naturalWidth=600; image.naturalHeight=1000;
  image.events.load();
  assert.equal(dialog.dataset.orientation,'portrait');
  image.naturalWidth=1600; image.naturalHeight=900;
  image.events.load();
  assert.equal(dialog.dataset.orientation,'landscape');
  const metadata=article.children[2].children[2];
  assert.equal(article.children[2].children[0].textContent,'История');
  assert.deepEqual(metadata.children.map(entry=>entry.children[0].textContent),['Источник','Адрес','Координаты']);
  assert.equal(article.children[2].children.length,3);
  assert.equal(document.body['dialog-open'],true);
  document.events.keydown({key:'Escape',preventDefault(){}});
  assert.equal(elements.get('#monument-overlay').hidden,true);
  assert.equal(document.body['dialog-open'],false);
});

test('empty map search displays an explanation and clears it on recovery', async () => {
  const {elements} = await start({records:[record(1)]});
  elements.get('#search').value='нет такого места';
  elements.get('#search').events.keydown({key:'Enter',preventDefault(){}});
  assert.equal(elements.get('#results').hidden,false);
  assert.match(elements.get('#results').children[0].textContent,/Ничего не найдено/);
  elements.get('#search').value='';
  elements.get('#search').events.keydown({key:'Enter',preventDefault(){}});
  assert.equal(elements.get('#results').hidden,true);
  assert.equal(elements.get('#results').children.length,0);
});

test('Facebook loads on expansion, updates width and caps height for the viewport', async () => {
  const {elements,markerObjects} = await start({records:[{...record(1),
    facebookPost:'https://www.facebook.com/permalink.php?story_fbid=post&id=123',facebookPostHeight:852}]});
  window.innerHeight=600;
  markerObjects[0].events.click();
  const publication=elements.get('#monument-detail').children[0].children[2].children[2];
  const frame=publication.children[1];
  assert.equal(frame.url,undefined);
  publication.clientWidth=460;
  publication.open=true;
  publication.events.toggle();
  assert.equal(new URL(frame.url).searchParams.get('width'),'460');
  assert.equal(frame.height,'450');
  publication.clientWidth=280;
  publication.events.toggle();
  assert.equal(new URL(frame.url).searchParams.get('width'),'280');
  publication.open=false;
  publication.clientWidth=400;
  publication.events.toggle();
  assert.equal(new URL(frame.url).searchParams.get('width'),'280');
});

test('shared point opens both cards separately and keeps its marker when filtered', async()=>{
  const a={...record(1),name:'Памятник ветеранам'};
  const b={...record(2),name:'Памятник матерям'};
  const {stats,elements,markerObjects}=await start({records:[a,b]});
  assert.equal(stats.markers,1);
  const marker=markerObjects[0];
  const detail=elements.get('#monument-detail');
  marker.events.click();
  assert.equal(detail.children[0].children[0].textContent,'Памятники на этой точке');
  assert.deepEqual(detail.children[0].children.slice(2).map(button=>button.textContent),[a.name,b.name]);
  detail.children[0].children[2].events.click();
  assert.equal(location.hash,'#m-1');
  detail.children[0].children.at(-1).events.click();
  detail.children[0].children[3].events.click();
  assert.equal(location.hash,'#m-2');
  elements.get('#close-monument').events.click();
  const search=elements.get('#search');
  search.value='матерям';
  search.events.input();
  await wait(220);
  marker.events.click();
  assert.equal(location.hash,'#m-2');
  assert.equal(stats.markers,1);
  assert.equal(detail.children[0].children[0].children[0].textContent,b.name);
});

test('the type selector combines with region, opens matching cards and keeps the map reset independent',async()=>{
  const records=[
    {...record(1), placeType:'memorial'},
    {...record(2), placeType:'plaque'},
    {...record(3), placeType:'plaque', region:'Астана', coords:[51.12,71.43]},
  ];
  const {elements,stats}=await start({records});
  const type=elements.get('#place-type');
  assert.deepEqual(type.children.map(option=>option.value), ['', 'memorial', 'personal', 'plaque', 'burial', 'historic', 'museum']);
  assert.equal(stats.markers,2); // Two different cards share the first point.
  const breakdown=elements.get('#type-counts');
  const counters=()=>Object.fromEntries(breakdown.children.map(child=>[child.dataset.placeType,child.children[1].textContent]));
  assert.equal(breakdown.hidden,false);
  assert.equal(breakdown.children.length,6);
  assert.equal(counters().memorial,'1');
  assert.equal(counters().plaque,'2');
  assert.equal(counters().museum,'0');
  type.value='plaque';type.events.change();
  assert.match(elements.get('#result-count').textContent,/Найдено: 2/);
  const region=elements.get('#region');
  region.value='Алматы';region.events.change();
  assert.equal(elements.get('#result-count').textContent,'Найдено: 1');
  assert.equal(counters().memorial,'1');
  assert.equal(counters().plaque,'1');
  assert.equal(breakdown.children.find(x=>x.dataset.placeType==='plaque')['is-selected'],true);
  elements.get('#reset-view').events.click();
  assert.equal(type.value,'plaque');
  elements.get('#search').events.keydown({key:'Enter',preventDefault(){}});
  assert.equal(location.hash,'#m-2');
  type.value='museum';type.events.change();
  assert.match(elements.get('#result-count').textContent,/Найдено: 0/);
  assert.match(elements.get('#results').children[0].textContent,/фильтры/);
  assert.equal(counters().plaque,'1');
  const query=elements.get('#search');
  query.value='Мемориал 1';
  query.events.keydown({key:'Enter',preventDefault(){}});
  assert.equal(counters().memorial,'1');
  assert.equal(counters().plaque,'0');
  query.value='';
  type.value='';type.events.change();
  assert.match(elements.get('#result-count').textContent,/Найдено: 2/);
  assert.equal(stats.markers,2);
});

test('photo badge follows the filtered cards at a shared point without recreating markers', async () => {
  const a={...record(1),name:'Обелиск с фотографией'};
  const b={...record(2),name:'Доска без снимка',photo:null};
  const c={...record(3),name:'Другой памятник',photo:null,coords:[43.260,76.957]};
  const {stats,elements,markerObjects}=await start({records:[a,b,c]});
  const withPhoto=markerObjects[0];
  assert.match(withPhoto.options.icon.html,/marker-photo-badge/);
  assert.doesNotMatch(markerObjects[1].options.icon.html,/marker-photo-badge/);
  assert.deepEqual(withPhoto.options.icon.iconSize,[24,24]);
  elements.get('#search').value='Доска без снимка';
  elements.get('#search').events.input();
  await wait(220);
  assert.doesNotMatch(withPhoto.options.icon.html,/marker-photo-badge/);
  elements.get('#search').value='';
  elements.get('#search').events.input();
  await wait(220);
  assert.match(withPhoto.options.icon.html,/marker-photo-badge/);
  assert.equal(stats.markers,2);
});


test('question badge and concrete clarification details follow shared-point filters', async () => {
  const a={...record(1),name:'Обелиск с фотографией'};
  const b={...record(2),name:'Доска без снимка',photo:null,clarifications:['location','installation']};
  const {stats,elements,markerObjects}=await start({records:[a,b]});
  const marker=markerObjects[0];
  assert.match(marker.options.icon.html,/marker-photo-badge/);
  assert.match(marker.options.icon.html,/marker-question-badge/);
  marker.events.click();
  const detail=elements.get('#monument-detail');
  const choices=detail.children[0].children.slice(2);
  assert.equal(choices[0].children.length,0);
  assert.match(choices[1].children[0].textContent,/Требуется уточнить/);
  choices[1].events.click();
  const notice=detail.children[0].children[2].children[0];
  assert.equal(notice.className,'clarification-notice');
  assert.equal(notice.children[0].textContent,'Требуется уточнить');
  assert.deepEqual(notice.children[1].children.map(item=>item.textContent),['Точное местоположение объекта','Год установки или открытия']);
  elements.get('#close-monument').events.click();
  const search=elements.get('#search');
  search.value='Обелиск с фотографией'; search.events.input(); await wait(220);
  assert.match(marker.options.icon.html,/marker-photo-badge/);
  assert.doesNotMatch(marker.options.icon.html,/marker-question-badge/);
  search.value='Доска без снимка'; search.events.input(); await wait(220);
  assert.doesNotMatch(marker.options.icon.html,/marker-photo-badge/);
  assert.match(marker.options.icon.html,/marker-question-badge/);
  assert.equal(stats.markers,1);
});
