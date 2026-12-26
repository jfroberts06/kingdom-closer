// node tools/bench.cjs s03 -> ms per 1080p frame
const {open}=require('./lib.cjs');(async()=>{const h=await open(process.argv[2],1920);if(h.err){console.log(h.err);process.exit(1)}const d=await h.p.evaluate('dur');await h.p.evaluate('draw(0)');let t=Date.now();for(let i=1;i<=4;i++)await h.p.evaluate(`shotFrame(${i*d/5})`);console.log('1080p ms/frame',(Date.now()-t)/4);process.exit()})()
