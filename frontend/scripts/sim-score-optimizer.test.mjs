import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import loadHighs from "highs";
import {optimizeLoadout, preferRecommendation} from "../../docs/calculator/loadout-optimizer.mjs";
import {empiricalSimScore} from "../../docs/calculator/model.mjs";
import {validateLoadout} from "../../docs/calculator/custom-loadouts.mjs";

const highs = await loadHighs();
const catalog = JSON.parse(await readFile(new URL("../../docs/api/v1/calculator/index.json", import.meta.url)));
const data = JSON.parse(await readFile(new URL("../../docs/api/v1/calculator/weapons.json", import.meta.url)));
const weapons = new Map(data.weapons.map(row => [row.id, row]));
const limits = {maxloadMass: -1, maxloadMassLeftConsoles: -1, maxloadMassRightConsoles: -1, maxDisbalance: -1};
const scenario = {aircraftId: "q_5l", aircraftReward:0, targetId: "airport_dwelling", roomMaxBr: 10.7, remainingHp: 160000};
const option = (tier, id, count = 1, extra = {}) => ({key: `${tier}:${id}`, id: `${tier}:${id}`, slot: tier, tier, preset: id,
  weapons: [[id, count]], mass: count, columns: tier + 1, cells: [{weapon: id, count, icon: "bombs_small", tier: tier + 1}],
  requires: [], bans: [], modifications: [], requiredWeapons: [], ...extra});
const run = (input = {}) => optimizeLoadout({definition: null, presets: [], lockedKeys: [], weapons, threshold: 160000,
  mode: "sim_score", reward: catalog.reward, scenario, ...input}, highs);

const base = {...scenario,targetId:'bombing_point_planes',remainingHp:25900,targetFullHp:25900,destructionThreshold:23310};
const globalRun = (input = {}) => run({mode:'global_sim_score',scenarios:[base,scenario],...input});

test('fighter airport score, custom search bound and global comparison use the same 80% estimate', () => {
  const fighter = {...scenario, aircraftId:'f_16a_block_20_mlu', aircraftReward:1};
  const definition = {columns:4,center:[0,1,2,3],limits,
    options:[0,1,2,3].map(tier=>option(tier,'us_2000lb_mk_84_ldgp'))};
  const result = run({definition, scenario:fighter});
  assert.equal(result.status, 'optimal');
  assert.ok(Math.abs(result.score - 343.7432150943396) < 1e-6);
  assert.ok(result.scoreUpper >= result.score - 1e-6 && result.scoreUpper <= result.score + 1e-6);
  const global = globalRun({presets:[option(0,'us_2000lb_mk_84_ldgp',4)],
    scenarios:[{...base,aircraftId:fighter.aircraftId,aircraftReward:1},fighter,{...fighter,targetId:'airport_storage'}]});
  for (const row of global.comparisons.filter(row=>row.targetId.startsWith('airport_'))) {
    assert.ok(Math.abs(row.score-result.score)<1e-6);
    assert.equal(row.estimate.aircraftFactor,.8);
  }
});

test('global score compares Q-5L unguided airport napalm with one base', () => {
  const presets = [option(0,'cn_gp_250_2_incendiary',8)];
  const result = globalRun({presets});
  assert.equal(result.status,'optimal');
  assert.equal(result.targetId,'airport_dwelling');
  assert.ok(Math.abs(result.score-807.4049827999582)<1e-6);
  assert.equal(result.estimate.destructionScore,0);
  assert.ok(result.comparisons.find(row => row.targetId === base.targetId).score < result.score);
});

test('global airport candidates reject guided and unknown guidance even if manually locked', () => {
  const map = new Map([['guided',{dmg:100000,rewardDmg:0,kind:'bomb',guidanceModes:['satellite']}],
    ['unknown',{dmg:90000,rewardDmg:0,kind:'bomb'}],
    ['plain',{dmg:10000,rewardDmg:10000,kind:'bomb',deliveryProfile:{guidance:'none'}}]]);
  const definition={columns:1,center:[0],limits,options:[option(0,'guided'),option(0,'unknown'),option(0,'plain')]};
  const result=globalRun({definition,weapons:map,lockedKeys:['0:guided']});
  const airport=result.comparisons.find(row=>row.targetId==='airport_dwelling');
  assert.ok(airport.score <= 180);
  assert.deepEqual(airport.preset.weapons,[['plain',1]]);
  assert.equal(result.targetId,'bombing_point_planes');
});

test('global base score caps a sortie at one base even when the old count is supplied', () => {
  const map=new Map([['plain',{dmg:12000,rewardDmg:12000,kind:'bomb',deliveryProfile:{guidance:'none'}}]]);
  const result=globalRun({weapons:map,presets:[option(0,'plain',5)],scenarios:[base],targetCount:100});
  assert.equal(result.status,'optimal');
  assert.equal(result.destroyedTargets,1);
  assert.equal(result.plan.length,1);
  assert.equal(result.plan.flat().reduce((sum,[,n])=>sum+n,0),5);
  const estimates=result.plan.map(delivered=>empiricalSimScore({...base,carried:result.preset.weapons,delivered,weapons:map,reward:catalog.reward}));
  assert.ok(Math.abs(result.score-estimates.reduce((sum,row)=>sum+row.totalScore,0))<1e-6);
  assert.equal(estimates.filter(row=>row.destructionScore===0).length,0);
});

test('global custom base score agrees with exhaustive legal loadouts delivered to one base', () => {
  const map=new Map([['plain',{dmg:55,rewardDmg:55,deliveryProfile:{guidance:'none'}}],
    ['fire',{dmg:40,scoreDmg:80,rewardDmg:40,deliveryProfile:{guidance:'none'}}],
    ['large',{dmg:120,rewardDmg:120,deliveryProfile:{guidance:'none'}}]]);
  const options=[option(0,'plain'),option(0,'fire'),option(1,'large'),option(1,'plain'),option(2,'fire'),option(2,'plain')];
  const definition={columns:3,center:[0,1,2],limits,options};
  const small={...base,targetFullHp:100,remainingHp:100,destructionThreshold:90};
  let maximum=0;
  for(let mask=1;mask<2**options.length;mask++) {
    const chosen=options.filter((_,i)=>mask & (1<<i));
    if(!validateLoadout(definition,chosen.map(row=>row.key)).valid) continue;
    const carried=chosen.flatMap(row=>row.weapons);
    maximum=Math.max(maximum,empiricalSimScore({...small,carried,weapons:map,reward:catalog.reward}).score);
  }
  const result=globalRun({definition,weapons:map,targetCount:2,scenarios:[small]});
  assert.equal(result.status,'optimal');
  assert.ok(Math.abs(result.score-maximum)<1e-6);
  assert.ok(result.scoreUpper<=maximum+1e-6);
  assert.equal(validateLoadout(definition,result.keys).valid,true);
});

test('global score ignores obsolete counts and leaves timed base searches unproved', () => {
  for(const targetCount of [0,-1,1.5,NaN]) assert.equal(globalRun({targetCount,presets:[option(0,'cn_gp_250_3_default',12)],scenarios:[base]}).plan.length,1);
  const timed={solve:(...args)=>({...highs.solve(...args),Status:'Time limit'})};
  const result=optimizeLoadout({mode:'global_sim_score',scenarios:[base],presets:[option(0,'cn_gp_250_3_default',12)],
    lockedKeys:[],weapons,reward:catalog.reward},timed);
  assert.equal(result.status,'feasible');
  assert.ok(result.scoreUpper>=result.score);
});

test('a proven airport score can beat the rigorous base upper bound without completing the base search', () => {
  const timed={solve:(...args)=>({...highs.solve(...args),Status:'Time limit'})};
  const result=optimizeLoadout({mode:'global_sim_score',scenarios:[base,scenario],targetCount:1,
    presets:[option(0,'cn_gp_250_2_incendiary',8)],lockedKeys:[],weapons,reward:catalog.reward},timed);
  assert.equal(result.status,'optimal');
  assert.equal(result.targetId,'airport_dwelling');
  assert.ok(result.comparisons[0].scoreUpper<result.score);
});

test('global base score excludes unknown score-damage stores without corrupting allocation constraints', () => {
  const map=new Map([['known',{dmg:100,rewardDmg:100,deliveryProfile:{guidance:'none'}}],['unknown',{dmg:1000,rewardDmg:1000,scoreDmg:null}]]);
  const result=globalRun({weapons:map,scenarios:[base],presets:[option(0,'known'),option(0,'unknown')]});
  assert.equal(result.status,'optimal');
  assert.equal(result.unknown,true);
  assert.deepEqual(result.preset.weapons,[['known',1]]);
});

test('unknown base destruction rewards cannot claim highest-total-score optimality', () => {
  assert.equal(run({scenario:{...scenario,targetId:'bombing_point_planes'}}).status,'unsupported');
});

test("SB objective maximizes predicted score, independently of zone count and reward coefficient", () => {
  const presets = [4, 6, 8].map(count => option(0, "cn_gp_250_2_incendiary", count, {id: `n${count}`}));
  const result = run({presets});
  assert.equal(result.status, "optimal");
  assert.equal(result.presetId, "n8");
  assert.ok(Math.abs(result.score - 807.4049827999582) < 1e-9);
  assert.equal(result.estimate.coverage, "within_condition_estimate");
  const capped = run({presets, scenario: {...scenario, remainingHp: 50000}});
  assert.equal(capped.presetId, "n4", "finite single-target HP changes the highest-score loadout");
  assert.ok(Math.abs(capped.score - .018 * 50000 * capped.estimate.multiplier) < 1e-6);
  assert.equal(preferRecommendation({preset: {}, objective: "sim_score", score: 800, targets: 1, reward: 1},
    {preset: {}, objective: "sim_score", score: 700, targets: 9, reward: 10}), true);
});

test("score recommendations exclude missing parameters and never invent a zero-damage candidate", () => {
  const map = new Map([['known', {dmg: 100, rewardDmg: 100, kg: 10}], ['unknown', {dmg: 1000000, kg: 1}],
    ['unknownDamage', {rewardDmg: 0, kg: 1}], ['zeroReward', {dmg: 150, rewardDmg: 0, kg: 20}]]);
  const presets = [...map.keys()].map(id => option(0, id));
  const result = run({weapons: map, presets});
  assert.equal(result.preset.weapons[0][0], 'zeroReward', 'explicit catalog rewardDmg zero is valid');
  assert.equal(result.unknown, true);
  const onlyUnknown = run({weapons: map, presets: presets.filter(row => row.weapons[0][0] === 'unknown')});
  assert.equal(onlyUnknown.status, 'infeasible');
  assert.equal(onlyUnknown.preset, undefined);
  assert.equal(run({presets, weapons: map, reward: null}).status, 'unsupported');
});

test("score mode retains native constraints, dependencies, bans, capacity and manual locks", () => {
  const map = new Map([['a', {dmg: 70, rewardDmg: 70, kg: 2}], ['b', {dmg: 200, rewardDmg: 200, kg: 2}],
    ['c', {dmg: 300, rewardDmg: 300, kg: 10}]]);
  const support = {...option(2, 'pod'), weapons: [], mass: 1, cells: []};
  const definition = {columns: 3, center: [0, 1, 2], limits: {...limits, maxloadMass: 5, maxloadMassLeftConsoles: 5,
    maxloadMassRightConsoles: 5, maxDisbalance: 5}, options: [option(0, 'a', 1, {mass: 2}),
    option(0, 'c', 1, {mass: 10}), option(1, 'b', 1, {mass: 2, requires: [{slot: 2, preset: 'pod'}]}), support]};
  const result = run({definition, weapons: map, lockedKeys: ['0:a']});
  assert.deepEqual(new Set(result.keys), new Set(['0:a', '1:b', '2:pod']));
  assert.equal(validateLoadout(definition, result.keys).valid, true);
  assert.equal(result.preset.weapons.reduce((sum, [, count]) => sum + count, 0), 2);
  const banned = {...definition, options: definition.options.map(row => row.key === '1:b' ? {...row, bans: [{slot: 0, preset: 'a'}]} : row)};
  assert.deepEqual(run({definition: banned, weapons: map, lockedKeys: ['0:a']}).keys, ['0:a']);
  const broken = {...definition, options: definition.options.map(row => row.key === '0:a' ? {...row, weapons: [['missing', 1]]} : row)};
  assert.equal(run({definition: broken, weapons: map, lockedKeys: ['0:a']}).status, 'infeasible');
});

test("equal predicted scores prefer fewer delivery types, then lower mass; reward preferences never sacrifice score", () => {
  const map = new Map([['a', {dmg: 50, rewardDmg: 50, kg: 10}], ['b', {dmg: 50, rewardDmg: 50, kg: 10}],
    ['uniform', {dmg: 100, rewardDmg: 100, kg: 10}], ['heavy', {dmg: 100, rewardDmg: 100, kg: 20}]]);
  const presets = [option(0, 'a', 1, {id: 'mixed', weapons: [['a', 1], ['b', 1]]}), option(0, 'heavy'), option(0, 'uniform')];
  for (const filters of [{}, {simpleLoadout: true}, {strictReward: true}]) assert.equal(run({weapons: map, presets, filters}).presetId, '0:uniform');
});

test("nonproportional mixed-damage objective agrees with exhaustive legal-loadout search", () => {
  const map = new Map([['bomb', {dmg: 25000, rewardDmg: 25000, kg: 2}], ['missile', {dmg: 30000, rewardDmg: 0, kg: 2}],
    ['napalm', {dmg: 10860, rewardDmg: 10860, scoreDmg: 14500, damage_model: 'napalm_splash_fire', kg: 1}]]);
  const options = [option(0, 'bomb'), option(0, 'napalm', 4), option(1, 'missile'), option(1, 'bomb'), option(2, 'napalm', 2)];
  const definition = {columns: 3, center: [0, 1, 2], limits, options};
  for (const hp of [30000, 50000, 160000]) {
    let maximum = 0;
    for (let mask = 1; mask < 2 ** options.length; mask++) {
      const selected = options.filter((_, index) => mask & (1 << index)), keys = selected.map(row => row.key);
      if (!validateLoadout(definition, keys).valid) continue;
      const carried = selected.flatMap(row => row.weapons);
      const estimate = empiricalSimScore({...scenario, remainingHp: hp, weapons: map, reward: catalog.reward, carried});
      maximum = Math.max(maximum, estimate.score);
    }
    const result = run({definition, weapons: map, scenario: {...scenario, remainingHp: hp}});
    assert.equal(result.status, 'optimal');
    assert.ok(Math.abs(result.score - maximum) < 1e-6, `${hp}: ${result.score} versus ${maximum}`);
    assert.ok(result.scoreUpper <= result.score + 1e-6);
  }
});


test("equal scores compare native presets and custom constant-M regions across different carried reward damage", () => {
  const map = new Map([['a',{dmg:50,rewardDmg:0,kg:1}],['b',{dmg:50,rewardDmg:0,kg:1}],['uniform',{dmg:60,rewardDmg:60,kg:1}]]);
  const mixed = option(0,'a',1,{id:'mixed',weapons:[['a',1],['b',1]]}), uniform=option(0,'uniform');
  for (const definition of [null,{columns:1,center:[0],limits,options:[mixed,uniform]}]) {
    const result=run({definition,presets:[mixed,uniform],weapons:map,scenario:{...scenario,remainingHp:1}});
    assert.equal(result.status,'optimal');
    assert.deepEqual(result.preset.weapons,[['uniform',1]]);
    assert.equal(result.simplicity.types,1);
  }
});

test("real B-57B low-HP native score ties prefer uniform delivery", async () => {
  const native=JSON.parse(await readFile(new URL('../../docs/api/v1/calculator/loadouts.json',import.meta.url)));
  const result=run({presets:native.aircraft['b-57b'],scenario:{aircraftId:'b-57b',aircraftReward:0,targetId:'airport_dwelling',roomMaxBr:10.7,remainingHp:160}});
  assert.equal(result.status,'optimal');
  assert.equal(result.simplicity.profiles,1);
  assert.equal(result.simplicity.types,1);
});
