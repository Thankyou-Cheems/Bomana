import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createSimScoreEstimator} from '../../docs/calculator/optimizer-ui.mjs';

// A small DOM seam exercises estimator interactions without claiming browser
// layout validation. Real rendering remains in sim-score-ui-smoke.mjs.
class Element {
  constructor(tag = 'div', text = '') { this.tagName = tag; this.children = []; this.dataset = {}; this.listeners = {}; this.value = ''; this.text = text; }
  set textContent(value) { this.text = value; this.children = []; }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(''); }
  get options() { return this.children; }
  get childNodes() { return this.children; }
  querySelector(tag) { return this.children.find(child => child.tagName === tag) || this.children.map(child => child.querySelector(tag)).find(Boolean); }
  append(...children) { this.children.push(...children.map(child => typeof child === 'string' ? new Element('#text', child) : child)); }
  replaceChildren(...children) { this.text = ''; this.children = children; }
  addEventListener(type, listener) { this.listeners[type] = listener; }
  fire(type, target = this) { this.listeners[type]?.({target}); }
}
const catalog = JSON.parse(await readFile(new URL('../../docs/api/v1/calculator/index.json', import.meta.url)));
const data = JSON.parse(await readFile(new URL('../../docs/api/v1/calculator/weapons.json', import.meta.url)));
const weaponId = 'cn_gp_250_2_incendiary';
const context = {aircraft: {id:'q_5l',reward:0}, targetId:'airport_dwelling', targetLabel:'生活区', hp:160000,
  carried:[[weaponId,8]], weapons:new Map(data.weapons.map(row => [row.id,row])), reward:catalog.reward,
  roomMaxBr:'10.7', brValues:catalog.br_values, validLoadout:true};
const find = (root, key) => root.dataset[key] !== undefined ? root : root.children.map(child => find(child,key)).find(Boolean);
const create = () => {
  const oldDocument = globalThis.document, oldOption = globalThis.Option;
  globalThis.document = {createElement: tag => new Element(tag), addEventListener() {}};
  globalThis.Option = class extends Element {constructor(text,value) {super('option',text);this.value=value;}};
  const root = new Element(), nodes = Object.fromEntries(['br','hp','rows','result','summary','full-delivery'].map(key => [key,new Element()]));
  nodes.hp.value = '100'; root.querySelector = selector => nodes[selector.match(/data-sim-score-([^\]]+)/)[1]];
  let changed=0, room=null;
  const ui = createSimScoreEstimator(root,{changeScenario: () => changed++,changeRoomBr: value => room=value,summary:nodes.summary});
  return {root,nodes,ui,changed: () => changed,room: () => room,restore: () => {globalThis.document=oldDocument;globalThis.Option=oldOption;}};
};

test('airport score stays unavailable when aircraft role metadata is missing', () => {
  const harness = create();
  try {
    harness.ui.update({...context,aircraft:{id:'q_5l'}});
    assert.equal(harness.root.dataset.coverage,'unavailable');
    assert.equal(find(harness.nodes.summary,'simScoreFull'),undefined);
  } finally {harness.restore();}
});

test('base display includes mixed-loadout destruction and labels damaged-target attribution as unknown', () => {
  const harness=create();
  try {
    const base={...context,aircraft:{id:'jh_7'},targetId:'bombing_point_planes',hp:25900,
      destructionThreshold:23310,carried:[['cn_gp_250_3_default',12]]};
    const {ui,nodes}=harness;ui.update(base);
    assert.equal(find(nodes.summary,'simScoreFull').textContent,'550.15');
    assert.equal(find(nodes.result,'simScoreDamage').textContent,'366.77');
    assert.equal(find(nodes.result,'simScoreDestruction').textContent,'183.38');
    nodes.rows.children[0].children[1].value='11';nodes.rows.fire('input',nodes.rows.children[0].children[1]);
    assert.equal(find(nodes.result,'simScoreDestruction').textContent,'0');
    ui.update({...base,aircraft:{id:'other'}});
    assert.equal(nodes.summary.textContent,'预计得分550.15 分');
    assert.equal(find(nodes.result,'simScoreDestruction').textContent,'183.38');
    ui.update({...base,aircraft:{id:'jh_7a'},carried:[['cn_ls_1000j',2],['cn_ts_250',2]]});
    assert.equal(nodes.summary.textContent,'预计得分546.74 分');
    assert.equal(find(nodes.result,'simScoreDamage').textContent,'364.49');
    assert.equal(find(nodes.result,'simScoreDestruction').textContent,'182.25');
    assert.match(nodes.result.textContent,/满血战区.*独立摧毁/);
    nodes.hp.value='50';nodes.hp.fire('input');
    assert.match(nodes.summary.textContent,/预计轰炸得分/);
    assert.equal(find(nodes.result,'simScoreDestruction').textContent,'未校准');
  }finally{harness.restore();}
});

test('summary shows full-load score while optional partial delivery keeps its own estimate', () => {
  const harness=create();
  try {
    const {root,nodes,ui}=harness;
    ui.update(context);
    assert.equal(find(nodes.summary,'simScoreFull').textContent,'807.4');
    assert.equal(root.dataset.coverage,'within_condition_estimate');
    assert.equal(nodes.summary.textContent,'预计得分807.4 分');
    const input=nodes.rows.children[0].children[1]; input.value='4'; nodes.rows.fire('input',input);
    assert.equal(find(nodes.result,'simScoreDeliveredScore').textContent,'403.7');
    assert.equal(find(nodes.summary,'simScoreFull').textContent,'807.4');
    assert.doesNotMatch(nodes.result.textContent,/低置信度|校准|模型伤害|挂载 M/);
    assert.equal(root.dataset.coverage,'within_condition_estimate');
    nodes['full-delivery'].fire('click');
    assert.equal(find(nodes.result,'simScoreDeliveredScore').textContent,'807.4');
  } finally {harness.restore();}
});

test('score estimator remaining-HP control changes the scenario and predicted score', () => {
  const harness=create();
  try {
    const {nodes,ui}=harness; ui.update(context);
    nodes.hp.value='31.25'; nodes.hp.fire('input');
    assert.equal(ui.scenario().remainingHp,50000);
    assert.equal(harness.changed(),1);
    assert.ok(Number(find(nodes.summary,'simScoreFull').textContent)<808);
    nodes.br.value='11.0'; nodes.br.fire('change'); assert.equal(harness.room(),'11.0');
    ui.update({...context,roomMaxBr:'11.0'});
    assert.equal(harness.root.dataset.coverage,'extrapolated');
    assert.doesNotMatch(nodes.result.textContent,/低置信度|精度未验证/);
  } finally {harness.restore();}
});

test('score estimator invalid delivered counts, HP and missing parameters are unavailable rather than zero scores', () => {
  const harness=create();
  try {
    const {root,nodes,ui}=harness; ui.update(context);
    const input=nodes.rows.children[0].children[1]; input.value='9'; nodes.rows.fire('input',input);
    assert.equal(root.dataset.coverage,'unavailable'); assert.equal(find(nodes.summary,'simScoreFull'),undefined);
    nodes['full-delivery'].fire('click'); nodes.hp.value=''; nodes.hp.fire('input');
    assert.equal(root.dataset.coverage,'unavailable');
    nodes.hp.value='100';
    const weapons=new Map(context.weapons); weapons.set(weaponId,{...weapons.get(weaponId),rewardDmg:undefined});
    ui.update({...context,weapons}); assert.equal(root.dataset.coverage,'unavailable');
    ui.update({...context,validLoadout:false}); assert.equal(root.dataset.coverage,'unavailable');
    assert.match(nodes.summary.textContent,/预计得分— 分暂无估算/);
  } finally {harness.restore();}
});

test('changing actual carried loadout resets delivery quantities and uses the new full-carried multiplier', () => {
  const harness=create();
  try {
    const {nodes,ui}=harness; ui.update(context);
    nodes.rows.children[0].children[1].value='4'; nodes.rows.fire('input',nodes.rows.children[0].children[1]);
    ui.update({...context,carried:[[weaponId,6]]});
    assert.equal(nodes.rows.children[0].children[1].value,'6');
    assert.equal(find(nodes.summary,'simScoreFull').textContent,'689.22');
    assert.equal(find(nodes.result,'simScoreDeliveredScore').textContent,'689.22');
  } finally {harness.restore();}
});
