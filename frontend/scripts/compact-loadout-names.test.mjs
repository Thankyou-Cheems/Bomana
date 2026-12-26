import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {presetTitle, storesTitle, presetTotals} from '../../docs/calculator/loadouts.mjs';

const read = file => JSON.parse(readFileSync(new URL(`../../docs/api/v1/calculator/${file}.json`, import.meta.url)));
const weapons = new Map(read('weapons').weapons.map(row => [row.id, row]));
const aircraft = read('loadouts').aircraft;

test('JH-7 title totals equal 250-3 records without changing native stores or cells', () => {
  const preset = aircraft.jh_7.find(row => row.id === 'jh_7_bomb250_gp');
  const before = JSON.stringify(preset), totals = presetTotals(preset, weapons);
  assert.equal(presetTitle(preset, weapons), '250-3 ×20');
  assert.equal(presetTitle(aircraft.jh_7[0], weapons), '250-3 ×12');
  assert.equal(JSON.stringify(preset), before);
  assert.deepEqual(presetTotals(preset, weapons), totals);
});

test('other native aircraft get the same compact presentation', () => {
  const preset = aircraft.a_10c.find(row => row.id === 'a_10c_mk82');
  assert.equal(presetTitle(preset, weapons), `${weapons.get('us_500lb_mk_82_ldgp').short} ×10`);
});

test('equal spelling never combines different weapon parameters or unknown records', () => {
  const source = weapons.get('cn_gp_250_3');
  for (const difference of [
    {kg: source.kg + 1}, {dmg: source.dmg + 1}, {rewardDmg: 0},
    {highDrag: true}, {guidanceModes: ['laser']},
    {guidanceKind: 'guided'},
    {releaseGroup: {...source.releaseGroup, high: 999}},
    {charge: {...source.charge, mass_kg: 100}}, {extraNativeParameter: 1},
  ]) {
    const map = new Map([['a', {...source, id:'a'}], ['b', {...source, id:'b', ...difference}]]);
    assert.equal(storesTitle([['a',8],['b',12]], map), '250-3 ×8 + 250-3 ×12');
  }
  const incomplete = new Map([['a',{id:'a',short:'250-3'}],['b',{id:'b',short:'250-3'}]]);
  assert.equal(storesTitle([['a',8],['b',12]], incomplete), '250-3 ×8 + 250-3 ×12');
  assert.equal(storesTitle([['a',8],['b',12]], new Map(), {a:'250-3',b:'250-3'}), '250-3 ×8 + 250-3 ×12');
});

test('equivalence ignores object property order and keeps native identities', () => {
  const a = weapons.get('cn_gp_250_3');
  const b = {...Object.fromEntries(Object.entries(a).reverse()), id:'b', charge:Object.fromEntries(Object.entries(a.charge).reverse())};
  const map = new Map([['a',a],['b',b]]);
  assert.equal(storesTitle([['a',8],['b',12]],map),'250-3 ×20');
  assert.equal(presetTitle({weapons:[['a',8],['b',12]],customName:'Saved'},map),'Saved: 250-3 ×20');
});

test('complete catalog titles preserve the sums of all native projectile quantities', () => {
  for (const rows of Object.values(aircraft)) for (const row of rows) {
    const before = JSON.stringify(row);
    const title = presetTitle(row, weapons);
    const count = [...title.matchAll(/×(\d+)/g)].reduce((sum, match) => sum + Number(match[1]), 0);
    assert.equal(count, row.weapons.reduce((sum,[,count])=>sum+count,0), row.id);
    assert.equal(JSON.stringify(row), before, row.id);
    assert.ok(!title.includes('·'), row.id);
  }
});
