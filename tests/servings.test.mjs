import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseServings, scaleText, scaleAmount, scaledRecipe } from '../src/kitchen/servings.ts'
const cases = JSON.parse(readFileSync(new URL('./fixtures/serving-scale.json', import.meta.url)))
for (const c of cases) test(`scale: ${c.text}`, () => assert.equal(scaleText(c.text,c.factor,c.names??[],c.amount??false),c.expected))
test('serving range uses explicit lower baseline, unknown portions require a baseline', () => {
  assert.equal(parseServings('原始份量 · 2—3 人份'),2)
  assert.equal(parseServings('十二人份'),12)
  assert.equal(parseServings('1/2人份'),.5)
  assert.equal(parseServings('无'),null)
  assert.equal(parseServings('12个'),null)
  assert.equal(scaleAmount('200g * n',2,3),'600g')
})
test('recipe changes preparation and steps from original data without accumulating rounding', () => {
  const r = {servings:'2 人份',ingredients:[{name:'鸡蛋',amount:'2 个'}],preparation:['打散2个鸡蛋'],steps:[{text:'加入鸡蛋2个，煮10分钟',title:'加入20g糖',cue:'倒入10ml水'}],notes:['使用30g黄油']}
  const scaled = scaledRecipe(r,2,4)
  assert.equal(scaled.ingredients[0].amount,'4 个')
  assert.equal(scaled.preparation[0],'打散4个鸡蛋')
  assert.equal(scaled.steps[0].text,'加入鸡蛋4个，煮10分钟')
  assert.equal(scaled.steps[0].cue,'倒入20ml水')
  assert.equal(r.ingredients[0].amount,'2 个')
  assert.equal(scaledRecipe(r,null,3),r)
  assert.equal(scaledRecipe(r,2,null),r)
})
