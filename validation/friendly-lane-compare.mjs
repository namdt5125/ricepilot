// Reproduce the prespecified friendly-fire screen or independent confirmation.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {runMatch,makeHouseBot} from '../sdk/arena-sim.mjs';
const baseline=readFileSync(new URL('./controller-v2.js',import.meta.url),'utf8');
const sha=x=>createHash('sha256').update(x).digest('hex');
assert.equal(sha(baseline),'9b7e0447cbdd306777ee9477d4081539d8ca58a9b538f4e496df91ae19c37cae');
const candidate=readFileSync(new URL('../controller.js',import.meta.url),'utf8');
const phase=process.argv[2]||'screen';
assert.ok(['screen','confirm'].includes(phase));
const seeds=phase==='screen'?16:32,baseSeed=phase==='screen'?1681400369:3730159471;
const rules=JSON.parse(readFileSync(new URL('../validation/rules-s3.0.1.json',import.meta.url),'utf8'));
const starter=readFileSync(new URL('../sdk/starter-controller.js',import.meta.url),'utf8');
const v1=readFileSync(new URL('../validation/controller-v1.js',import.meta.url),'utf8');
const opponents=['starter','brawler','hunter','flow-tanks','hunter-tanks','mixed-flow','baseline-flow','hunter-air','hunter-mixed-air'];
const total=()=>({wins:0,losses:0,draws:0,eliminated:0,friendly_hits:0,friendly_damage:0});
const result={phase,seeds,baseSeed,games_per_variant:seeds*2*opponents.length,baseline_sha256:sha(baseline),candidate_sha256:sha(candidate),criterion:'At least four more points overall; starter points no lower; elimination losses no higher; zero exceptions. Screen pass requires independent confirmation before any upload.',baseline:total(),candidate:total(),opponents:{},exceptions:0};
const expected=JSON.parse(readFileSync(new URL(`friendly-lane-${phase}-results.json`,import.meta.url),'utf8'));
assert.equal(sha(baseline),expected.baseline_sha256);
assert.equal(sha(candidate),expected.candidate_sha256);
assert.equal(sha(readFileSync(new URL('../sdk/arena-sim.mjs',import.meta.url))),expected.sdk_sha256,'SDK changed');
assert.equal(sha(starter),expected.starter_sha256,'Starter changed');
function load(source){delete globalThis.controller;new Function(source)();const c=globalThis.controller,tick=c.tick.bind(c);c.tick=o=>{try{return tick(o);}catch(e){result.exceptions++;throw e;}};return c;}
for(const opponent of opponents){
  const row={baseline:0,candidate:0,improved:0,regressed:0};
  for(let n=0;n<seeds;n++)for(const side of [0,1]){
    const values=[],seed=(baseSeed+Math.imul(n,2654435761))>>>0;
    for(const [label,source]of [['baseline',baseline],['candidate',candidate]]){
      let enemy;
      if(opponent==='starter')enemy=load(starter);
      else if(opponent==='flow-tanks')enemy=load(baseline);
      else if(opponent==='baseline-flow')enemy=load(v1);
      else if(opponent==='mixed-flow')enemy=load(v1.replace("['apc', 'apc', 'apc', 'apc']","['mbt', 'apc', 'apc', 'scout']"));
      else{
        enemy=makeHouseBot({style:opponent.startsWith('hunter-')?'hunter':opponent});
        if(opponent==='hunter-tanks')enemy.draft=()=>['mbt','mbt','mbt'];
        if(opponent==='hunter-air')enemy.draft=()=>['drone','drone','missile','missile'];
        if(opponent==='hunter-mixed-air')enemy.draft=()=>['drone','mbt','missile','scout'];
      }
      const ours=load(source), shooters=new Map();
      const {final}=runMatch(seed,side?enemy:ours,side?ours:enemy,{rules,onTick(state,events){
        for(const e of events){
          if(e.kind==='fire')shooters.set(e.shell,e.unit);
          if(e.kind==='hit'){
            const victim=state.units.find(u=>u.id===e.unit), shooter=state.units.find(u=>u.id===shooters.get(e.shell));
            if(victim?.side===side && shooter?.side===side){result[label].friendly_hits++;result[label].friendly_damage+=e.damage;}
          }
        }
      }});
      assert.equal(result.exceptions,0);
      const value=final.winner==null?0.5:final.winner===side?1:0;
      result[label][value===1?'wins':value===0?'losses':'draws']++;
      if(value===0&&final.reason==='eliminated')result[label].eliminated++;
      row[label]+=value;values.push(value);
    }
    if(values[1]>values[0])row.improved++;
    if(values[1]<values[0])row.regressed++;
  }
  result.opponents[opponent]=row;
  console.log(JSON.stringify({opponent,...row}));
}
const points=x=>x.wins+x.draws/2;
result.pass=points(result.candidate)>=points(result.baseline)+4&&result.opponents.starter.candidate>=result.opponents.starter.baseline&&result.candidate.eliminated<=result.baseline.eliminated&&result.exceptions===0;
for(const key of ['baseline','candidate','opponents','exceptions','pass'])assert.deepEqual(result[key],expected[key],key);
assert.equal(result.pass,true);
console.log(JSON.stringify({reproduced:true,phase,pass:result.pass,baseline:result.baseline,candidate:result.candidate}));
