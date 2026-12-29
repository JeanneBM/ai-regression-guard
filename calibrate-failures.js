'use strict';
const {mass}=require('./calibrate');
const {compare}=require('./index');
const bounded=require('./examples/bounded-policy.json');

// Isolate reliability from quality by holding every completed measurement fixed.
function suite(n,p,tolerance) {
  const weights=mass(n,p);
  const runs=weights.map((_,failed)=>({suite:'stable',cases:Array.from({length:n},(_,i)=>
    i<failed ? {id:'Q-r'+i,status:'AGENT_FAIL'} :
      {id:'Q-r'+i,status:'PASS',metrics:{exception_cited:1,cost_usd:0.01}})}));
  let alarm=0, gap=0, excess=0;
  for (const [i,a] of runs.entries()) for (const [j,b] of runs.entries()) {
    const {verdict,regressions}=compare(a,b,{...bounded,AGENT_FAIL:{tolerance}});
    if (regressions) excess+=weights[i]*weights[j];
    if (verdict==='REGRESSION') alarm+=weights[i]*weights[j];
    if (verdict==='INCONCLUSIVE') gap+=weights[i]*weights[j];
  }
  // An incomplete question takes precedence across the suite.
  const incomplete=1-(1-gap)**8;
  return {anyExcess:1-(1-excess)**8,regression:(1-gap)**8-(1-gap-alarm)**8,incomplete};
}
if (require.main===module) {
  for (const n of [10,13]) for (const p of [0.01,0.05]) for (const t of [0,0.2]) {
    const {anyExcess,regression,incomplete}=suite(n,p,t);
    const rates=[anyExcess,regression,incomplete].map(x=>(100*x).toFixed(3)+"%");
    console.log("| "+[n,p,t,...rates].join(" | ")+" |");
  }
}
module.exports={suite};
