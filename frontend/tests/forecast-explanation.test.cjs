const {test}=require('node:test')
const assert=require('node:assert/strict')

test('forecast explanation ranks actual contributions and keeps risk direction and units',async()=>{
 const {forecastFactors}=await import('../src/forecastExplanation.ts')
 const prediction={status:'ok',explanation:{contributions:[
  {feature:'active_days',value:4,contribution:-.12},
  {feature:'mean_assessment_score',value:35,contribution:.2},
  {feature:'material_interactions',value:15,contribution:.03},
  {feature:'assessment_count',value:2,contribution:-.01},
  {feature:'unknown_feature',value:4,contribution:9},
 ]}}
 const before=JSON.stringify(prediction),factors=forecastFactors(prediction)
 assert.deepEqual(factors.map(x=>x.feature),['mean_assessment_score','active_days','material_interactions'])
 assert.deepEqual(factors.map(x=>x.raisesRisk),[true,false,true])
 assert.match(factors[0].impact,/\+20 điểm cảnh báo/)
 assert.match(factors[1].impact,/−12 điểm cảnh báo/)
 assert.ok(factors[0].suggestion)
 assert.equal(factors[1].suggestion,undefined)
 assert.equal(JSON.stringify(prediction),before,'Never change the saved prediction')
 assert.doesNotMatch(JSON.stringify(factors),/%|chắc chắn|sẽ đạt/)
})

test('forecast explanation handles absent data, invalid values, duplicates and time-only factors',async()=>{
 const {forecastFactors}=await import('../src/forecastExplanation.ts')
 assert.deepEqual(forecastFactors({status:'model_unavailable'}),[])
 assert.deepEqual(forecastFactors({status:'ok'}),[])
 const factors=forecastFactors({status:'ok',explanation:{contributions:[
  {feature:'active_days',value:0,contribution:.1},
  {feature:'days_since_last_activity',value:43,contribution:.4},
  {feature:'mean_assessment_score',value:null,contribution:.2},
  {feature:'assessment_count',value:1,contribution:NaN},
  {feature:'elapsed_days',value:3,contribution:.01},
  {feature:'active_days',value:0,contribution:.1},
 ]}})
 assert.deepEqual(factors.map(x=>x.feature),['active_days','elapsed_days'])
 assert.equal(factors[1].suggestion,undefined,'Calendar time must not become an instruction to wait for a better score')
})
