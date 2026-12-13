#!/usr/bin/env node
/**
 * Builds the plugin's live world view (plugin/web) from the public demo at the repository root, and the list
 * of worlds the server knows (plugin/server/data/worlds.json).
 *
 * The demo's world.js holds a sample town. Each patch below swaps one piece of sample data or one simulated
 * behaviour for the live world, and every one of them only acts when window.MW_LIVE is present (set by
 * plugin/web/live.js when the server put real data in the page). Each patch must match exactly once, so a
 * change to the demo that moves a patch point fails the build instead of shipping a half-live town.
 *
 *   node scripts/build-view.mjs           write plugin/web and plugin/server/data/worlds.json
 *   node scripts/build-view.mjs --check   fail if they are out of date (for CI)
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const web = path.join(root, 'plugin', 'web');
const dataDir = path.join(root, 'plugin', 'server', 'data');
const check = process.argv.includes('--check');
const L = 'window.MW_LIVE';

function patch(name, src, edits) {
  for (const [find, replace, count = 1] of edits) {
    const n = src.split(find).length - 1;
    if (n !== count) throw new Error(`${name}: expected ${count} of ${JSON.stringify(find.slice(0, 80))}, found ${n}`);
    src = src.split(find).join(replace);
  }
  return src;
}

// ------------------------------------------------------------------------------------------------ world.js
const worldEdits = [
  // The town plan: your houses on the slots of the sample town (the slots keep their geometry).
  ['We=[', `We=(${L}?MW_LIVE.plan:t=>t)([`],
  ['],Le=Object.fromEntries(We.map(', ']),Le=Object.fromEntries(We.map('],
  // Where the courtiers stand, and the cats' homes, when those buildings are not in your town.
  ['Object.entries({vazir:["townhall"', `Object.entries((${L}?MW_LIVE.posts:t=>t)({vazir:["townhall"`],
  ['mohtaseb:["guild",2.4]})', 'mohtaseb:["guild",2.4]}))'],
  ['Bn=jn.map(', `Bn=(${L}?MW_LIVE.cats(jn,Le):jn).map(`],
  ['Le.home.herAt', '(Le.home||{}).herAt'],
  // House details, jobs, letters, Council cards, quests and the numbers in the sky.
  ['for(const t in bs)', `for(const t in ${L}?(MW_LIVE.details(bs),{}):bs)`],
  [';const ks=[', `;${L}&&(lr=MW_LIVE.jobs());const ks=[`],
  [';const Is=[', `;${L}&&(ir=MW_LIVE.proposals());const Is=[`],
  [';const Ps=', `;${L}&&(cr=MW_LIVE.quests());const Ps=`],
  ['function Ss(){', `function Ss(){if(${L})return MW_LIVE.metrics();`],
  ['function Gs(){', `function Gs(){if(${L})return void(h=MW_LIVE.state(bs));`],
  ['Rs.forEach(', `(${L}?MW_LIVE.letters():Rs).forEach(`],
  ['vr=Rs.filter(', `vr=(${L}?[]:Rs).filter(`],
  // No simulated work, Council cards or money in a live town.
  ['a.cap||setInterval(', `a.cap||${L}||setInterval(`, 3],
  ['a.cap||setTimeout(()=>{document.hidden||Ds()},14e3)', `a.cap||${L}||setTimeout(()=>{document.hidden||Ds()},14e3)`],
  // The film tour visits buildings by name: skip the ones your town does not have.
  ['["studio",15],["wide2",19]]', '["studio",15],["wide2",19]].filter(t=>/^wide/.test(t[0])||Le[t[0]])'],
  // The view's buttons reach the server.
  ['function(t,o){if(ir=ir.filter(o=>o!==t),"accept"===o){', `function(t,o){if(${L}&&MW_LIVE.decide(t,o),ir=ir.filter(o=>o!==t),"accept"===o){`],
  ['t.done=o,t.doneAt=o?Date.now():0', `t.done=o,t.doneAt=o?Date.now():0,${L}&&MW_LIVE.questDone(t,o)`],
  ['cr.push({id:"q"+Date.now()', `${L}&&MW_LIVE.addQuest(e.slice(0,200),n,Wa),cr.push({id:"q"+Date.now()`],
  ['function(t){cr=cr.filter(o=>o!==t),Lr(),fr()}', `function(t){${L}&&MW_LIVE.questDrop(t),cr=cr.filter(o=>o!==t),Lr(),fr()}`],
  // Words that only fit the demo.
  [
    '"Rejected. In your own world you give a reason, and the courtiers learn from it."',
    `(${L}?"Rejected. Tell the courtiers why in Claude, and they learn from it.":"Rejected. In your own world you give a reason, and the courtiers learn from it.")`,
  ],
  [
    '"In your own world you ask "+i+" here, or send a request to the "+o.name+" project in Claude. A bird brings the answer to your bell."',
    `(${L}?"Ask "+i+" from Claude with /myworld:world ask, naming "+o.name+". A bird brings the answer to your bell.":"In your own world you ask "+i+" here, or send a request to the "+o.name+" project in Claude. A bird brings the answer to your bell.")`,
  ],
  [
    '"Updated by the "+(e.updatedBy||o.name)+" project "+hr(e.updatedAt)+" · sample data":"Sample data"',
    `(${L}?"Updated "+hr(e.updatedAt)+(e.updatedBy?" · from "+e.updatedBy:""):"Updated by the "+(e.updatedBy||o.name)+" project "+hr(e.updatedAt)+" · sample data"):${L}?"":"Sample data"`,
  ],
  [
    '". In your own world your partner signs in and plays their own character, with their own quests."',
    `(${L}?". Add quests for them in the quest book, or ask Claude to.":". In your own world your partner signs in and plays their own character, with their own quests.")`,
  ],
  // A refresh from the server flows into the open town: new letters arrive by bird.
  [
    'window.__mw={select:Jr,',
    'window.__mw={toast:_a,live:()=>{if(!window.MW_LIVE)return;lr=MW_LIVE.jobs(),ir=MW_LIVE.proposals(),cr=MW_LIVE.quests(),MW_LIVE.details(bs);' +
      'const g=new Map(xr.map(l=>[l.id,l]));let m=!1,f=0;' +
      'MW_LIVE.letters().reverse().forEach(l=>{const k=g.get(l.id);if(k)return void((k.at!==l.at||k.msg!==l.msg||k.title!==l.title)&&(k.title=l.title,k.msg=l.msg,k.at=l.at,m=!0));' +
      'Cr.has(l.id)||(s||document.hidden||f>=3?Hr(l,!0,f>=3):(f++,Cr.add(l.id),Jn(l.house,l)))});' +
      'm&&(xr.sort((t,o)=>o.at-t.at),Za(Ea)&&zr()),fr()},select:Jr,',
  ],
];

// ------------------------------------------------------------------------------------------------ themes.js
const themeEdits = [
  ['const l=n[o.w]?o.w:"isfahan";', 'const l=n[o.w]?o.w:window.MW_LIVE_DATA&&n[MW_LIVE_DATA.world]?MW_LIVE_DATA.world:"isfahan";'],
  ['document.title="MyWorld · "+d.name+", "+d.year', 'document.title=(window.MW_LIVE_DATA?MW_LIVE_DATA.name:"MyWorld")+" · "+d.name+", "+d.year'],
];

// ------------------------------------------------------------------------------------------------ index.html
const htmlEdits = [
  ['<script src="themes.js"></script>', '<!--MW_DATA-->\n<script src="live.js"></script>\n<script src="themes.js"></script>'],
  [' A demo with sample data.">', '">'],
  [
    '<p class="by">A demo with sample data · <a href="https://sidraw.com/contact/" target="_blank" rel="noopener">Get your own world</a> · by Sidraw</p>',
    '<p class="by">Live from your world · MyWorld by <a href="https://sidraw.com" target="_blank" rel="noopener">Sidraw</a></p>',
  ],
  [
    '\n  <a id="btnOwn" class="it" href="https://sidraw.com/contact/" target="_blank" rel="noopener"><span>Get your own world</span><svg viewBox="0 0 24 24"><path d="M4 12h16M14 6l6 6-6 6"/></svg></a>',
    '',
  ],
];

// ------------------------------------------------------------------------------------------------ worlds.json
function readWorlds(themesSrc) {
  const any = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : any()), apply: () => any(), set: () => true });
  const sandbox = { document: any(), location: { search: '', hash: '' }, localStorage: { getItem: () => null, setItem() {} }, URLSearchParams };
  sandbox.window = sandbox;
  vm.runInNewContext(themesSrc, sandbox, { filename: 'themes.js', timeout: 5000 });
  const list = sandbox.MW_THEMES;
  const groups = sandbox.MW_GROUPS;
  if (!Array.isArray(list) || list.length < 1) throw new Error('themes.js: no MW_THEMES');
  const groupOf = {};
  for (const [g, ids] of groups || []) for (const id of ids) groupOf[id] = g;
  return list.map((t) => ({
    id: t.id,
    name: t.name,
    region: t.region,
    year: t.year,
    era: t.era,
    art: t.art,
    group: groupOf[t.id] || '',
    blurb: t.blurb,
    credit: t.credit || '',
    agents: t.agents,
    civic: t.civic,
    people: t.people,
  }));
}

// ------------------------------------------------------------------------------------------------ build
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const themesSrc = read('themes.js');
const outputs = {
  [path.join(web, 'world.js')]: patch('world.js', read('world.js'), worldEdits),
  [path.join(web, 'themes.js')]: patch('themes.js', themesSrc, themeEdits),
  [path.join(web, 'index.html')]: patch('index.html', read('index.html'), htmlEdits),
  [path.join(web, 'vendor', 'three.min.js')]: read('vendor/three.min.js'),
  [path.join(web, 'vendor', 'OrbitControls.js')]: read('vendor/OrbitControls.js'),
  [path.join(dataDir, 'worlds.json')]: JSON.stringify(readWorlds(themesSrc), null, 1) + '\n',
};

// The patched scripts must still parse.
for (const f of ['world.js', 'themes.js']) new vm.Script(outputs[path.join(web, f)], { filename: f });
if (!fs.existsSync(path.join(web, 'live.js'))) throw new Error('plugin/web/live.js is missing');

let stale = 0;
for (const [file, content] of Object.entries(outputs)) {
  const rel = path.relative(root, file);
  const same = fs.existsSync(file) && fs.readFileSync(file, 'utf8') === content;
  if (check) {
    if (!same) {
      stale++;
      console.error(`out of date: ${rel}`);
    }
    continue;
  }
  if (same) continue;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  console.log(`wrote ${rel} (${(content.length / 1024).toFixed(0)} KB)`);
}
if (check && stale) {
  console.error('Run: node scripts/build-view.mjs');
  process.exit(1);
}
if (!check) console.log(`${worldEdits.length + themeEdits.length + htmlEdits.length} patches applied; ${JSON.parse(outputs[path.join(dataDir, 'worlds.json')]).length} worlds.`);
