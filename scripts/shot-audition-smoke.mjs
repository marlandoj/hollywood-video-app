/**
 * Local-only browser proof. Run with Node and playwright-core, Chromium,
 * Bun, FFmpeg and eSpeak NG installed. Never target a supplied origin.
 */
import assert from "node:assert/strict";
import {createHash, randomUUID} from "node:crypto";
import {execFileSync, spawn} from "node:child_process";
import {createRequire} from "node:module";
import {mkdtempSync, readFileSync, writeFileSync, mkdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {once} from "node:events";
import {createServer} from "node:http";

const require = createRequire(import.meta.url);
const {chromium} = require("playwright-core");
const root = mkdtempSync(join(tmpdir(), "rough-cut-audition-"));
const evidence = resolve(process.argv[2] ?? join(root, "evidence"));
mkdirSync(evidence, {recursive:true});
console.log("Browser proof in", evidence);
const hash = data => createHash("sha256").update(data).digest("hex");
const read = file => readFileSync(join(root, file));
const json = file => JSON.parse(read(file));
const script = readFileSync("docs/evidence/release-3/scripts/feature.fountain","utf8");
const scene = script.slice(script.indexOf("INT. CLOCK TOWER WORKSHOP - DAY"), script.indexOf("EXT. CAUSEWAY - DAY")).trim();
const front = createServer(async (req, res) => {
  if (req.url === "/" || req.url === "/vendor/hls.min.js") {
    const html = req.url === "/";
    res.setHeader("content-type", html ? "text/html; charset=utf-8" : "text/javascript");
    res.end(readFileSync(html ? "packages/frontend/src/index.html" : require.resolve("hls.js/dist/hls.min.js")));
    return;
  }
  const headers = {...req.headers};
  delete headers.host;
  const body = [];
  for await (const chunk of req) body.push(chunk);
  const response = await fetch(api + req.url, {method:req.method, headers, body:body.length ? Buffer.concat(body) : undefined});
  const reply = Object.fromEntries(response.headers);
  delete reply["transfer-encoding"];
  res.writeHead(response.status,reply);
  res.end(Buffer.from(await response.arrayBuffer()));
});
front.listen(0,"127.0.0.1");
await once(front,"listening");
const origin = "http://127.0.0.1:" + front.address().port;
// Start the real API and worker in an isolated directory with no inherited
// provider policy, billing credentials, remote storage, or model settings.
const env = Object.fromEntries(["PATH","HOME","LD_LIBRARY_PATH","HV_ESPEAK_DATA_PATH","HV_ESPEAK_PATH"].map(k=>[k,process.env[k]]));
Object.assign(env, {HV_TOKEN_SECRET:randomUUID(),HV_FRONTEND_ORIGIN:origin,HV_STUDIO_LIPSYNC:"0",
  HV_PROVIDER_POOL:'["image:mock"]',HV_ANIMATIC_PROVIDER_POOL:'["mock"]',HV_NARRATION:"1",HV_ANIMATIC_CAPTIONS:"0",
  HV_QUEUE_PATH:join(root,"jobs.json"),HV_ARTIFACT_ROOT:join(root,"media"),HV_PROJECT_STATE_PATH:join(root,"projects.json"),
  HV_COST_LEDGER_PATH:join(root,"cost.json"),HV_REVIEW_QUEUE_PATH:join(root,"reviews.json"),HV_WORKER_POLL_MS:"120"});
const child = spawn("bun", ["--no-env-file", "-e", `
  import {createApiServer} from "./packages/api/src/server";
  import {runWorker} from "./packages/queue/src/worker";
  const server = createApiServer({hostname:"127.0.0.1",port:0});
  console.log("LOCAL_PORT=" + server.port);
  await runWorker();
`], {env,stdio:["ignore","pipe","inherit"]});
let browser, page, api;
try {
  api = await new Promise((accept,reject)=>{
    child.stdout.on("data",data=>{const port = data.toString().match(/LOCAL_PORT=(\d+)/);if(port)accept("http://127.0.0.1:"+port[1]);});
    child.on("error",reject);
    child.on("exit",code=>reject(new Error("Service exited "+code)));
  });
  const made = await fetch(api+"/api/projects",{method:"POST"});
  assert.equal(made.status,201);
  const {projectId,token,projectUrl} = await made.json();
  // Leave the API rate limits in place. The fixture setup, creator reload
  // and two cold phone browsers share the same address and module budget.
  let lastLoad;
  const pace = async () => {
    const delay = lastLoad + 62000 - Date.now();
    if (delay > 0) await new Promise(resolve=>setTimeout(resolve,delay));
  };
  async function project(path="", method="GET", data, headers={}) {
    const response = await fetch(api+"/api/projects/"+projectId+path,{method,
      headers:{authorization:"Bearer "+token,"content-type":"application/json",...headers},
      ...(data===undefined ? {} : {body:Buffer.isBuffer(data)?data:JSON.stringify(data)})});
    const result = await response.json();
    assert.ok(response.ok, path+": "+result.error);
    return result;
  }
  // Fixture preparation only. Cast permission is still pending. These solid
  // wardrobe swatches carry no likeness and are never used as a face test.
  let version=0;
  const swatches=[];
  // Use two stock presets without random breath noise so this fixture also
  // checks exact PCM on the changed shot. Other fresh reads can vary.
  for (const [name,description,voice,color] of [["WREN","Mustard scarf and leather apron.","en-us","0xd4af37"],
      ["OSWIN","Magnifying loupe on a cord.","en-us+m3","0x708090"]]) {
    const path="/cast/"+randomUUID();
    const appearance=script.split("\n").find(line=>line.startsWith(name+" "));
    await project(path,"PUT",{expectedVersion:version++,character:{name,kind:"original-fictional",aliases:[],appearance,
      wardrobe:[{sceneNumber:null,description}],voice:{voice,pitch:name==="WREN"?65:50},permission:{status:"pending",scope:"project",sceneNumbers:[],expiresAt:null,attested:false}}});
    const png=execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","color=c="+color+":s=96x96","-frames:v","1","-threads","1","-c:v","png","-f","image2pipe","pipe:1"]);
    const {asset}=await project(path+"/references","POST",png,{"content-type":"image/png","x-hv-reference-attested":"true","x-hv-cast-version":String(version++)});
    swatches.push(asset.sha256);
    await project(path+"/reference-lock","PUT",{expectedVersion:version++,lock:{label:name+" wardrobe swatch",assetIds:[asset.id]}});
  }

  browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH ?? "/usr/bin/chromium"});
  page = await browser.newPage({viewport:{width:1280,height:960}});
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  page.on("response",async res=>{
    if (res.status()>=400) console.error(res.status(),res.request().resourceType(), (await res.json().catch(()=>({}))).error);
  });
  const byName = name => page.getByRole("button",{name,exact:true});
  async function ready(name) {
    const button=byName(name);
    await Promise.race([button.waitFor({timeout:180000}),page.locator('#studio [data-state="error"]:visible').first().waitFor({timeout:180000}).then(async()=>{
      throw new Error(await page.locator('#studio [data-state="error"]:visible').first().innerText());
    })]);
    return button;
  }
  async function press(name) {console.log(name);await (await ready(name)).click();}
  const shot = async (name,selector) => {
    const target=page.locator(selector);
    await target.screenshot({path:join(evidence,name+".png"),animations:"disabled"});
  };
  await page.goto(projectUrl);
  lastLoad=Date.now();
  await page.locator("#studio-script:enabled").waitFor();
  await page.locator("#studio-script").fill(scene);
  await page.locator("#studio-rights").check();
  await press("Hand it to the crew");
  await press("Plan the film");
  await ready("Approve and draw the storyboard");
  // Short-film dialogue is on the first shot. Give three lines ten seconds
  // and the remaining six beats four each, keeping all crew direction.
  const plan=await project("/direction");
  assert.equal(plan.plan.length,7);
  let direction=plan.direction;
  for (const [i,row] of plan.plan.entries()) {
    const saved=direction.entries.find(entry=>entry.source.id===row.source.id);
    ({direction}=await project("/direction/"+row.source.id,"PUT",{expectedVersion:direction.version,
      expectedScriptVersion:plan.scriptVersion,sourceHash:row.sourceHash,settings:{...saved.settings,durationFrames:i===0?300:120}}));
  }
  await page.locator("#studio-cast-attested").check();
  await press("Approve and draw the storyboard");
  await ready("Approve and make the final film");
  await press("Audition shot 1");
  await ready("Estimate draft takes");
  await press("Back to cut");
  await press("Approve and make the final film");
  await press("Share with a reviewer");
  const share=page.getByRole("link",{name:"Open review link"});
  await share.waitFor();
  const oldUrl=await share.getAttribute("href");
  const before=await project(), initial=await project("/direction");
  const firstMix=json("jobs.json").find(job=>job.stage==="sound-mix");
  const firstHash=hash(read("media/"+firstMix.output.mp4Path));
  await pace();
  await shot("00-storyboard","#studio .storyboard-strip");
  await press("Audition shot 1");
  await ready("Estimate draft takes");
  await page.locator(".take-context summary").click();
  await shot("01-direction",".quick-audition");
  await page.locator(".take-context summary").click();
  await page.locator(".quick-audition").getByLabel("Number of takes").selectOption("3");
  await press("Estimate draft takes");
  await ready("Approve and render drafts");
  assert.equal((await project()).jobs.length,before.jobs.length);
  await press("Approve and render drafts");
  await press("Play all takes");
  await page.waitForFunction(()=>[...document.querySelectorAll(".take-card video")].every(v=>v.currentTime>.45));
  await press("Pause all takes");
  await press("Take B");
  await ready("Adopt Take B direction");
  await shot("02-compare",".quick-audition");
  await press("Adopt Take B direction");
  await ready("Approve and render revised preview");
  await shot("03-estimate","#studio");
  assert.equal((await project()).jobs.length,before.jobs.length+1);
  await press("Approve and render revised preview");
  await ready("Approve and render revised final");
  await page.reload();
  lastLoad=Date.now();
  await ready("Approve and render revised final");
  assert.equal((await project()).jobs.length,before.jobs.length+2);
  await press("Approve and render revised final");
  await ready("Share with a reviewer");
  await page.waitForFunction(()=>document.querySelector("#studio video")?.readyState>=2);
  await page.locator(".revision-receipt summary").click();
  await shot("04-reuse",".revision-receipt");
  await press("Share with a reviewer");
  await share.waitFor();
  const newUrl=await share.getAttribute("href");
  assert.notEqual(oldUrl,newUrl);
  const after=await project();
  console.log("Rendered",after.jobs.map(j=>j.stage));
  assert.deepEqual(errors,[]);
  // VERIFY
  const jobs=json("jobs.json"), costs=json("cost.json");
  const media=path=>read("media/"+path);
  const directionAfter=await project("/direction");
  const drafts=jobs.find(job=>job.stage==="take-preview");
  assert.equal(drafts.output.takeClips.length,3);
  const selected=drafts.shotTakes.takes[1];
  assert.deepEqual(directionAfter.direction.entries.find(entry=>entry.source.id==="shot-1-1").settings,selected.settings);
  assert.deepEqual(directionAfter.continuity.scenes[0].characters,initial.continuity.scenes[0].characters);
  const stages={};
  for (const stage of ["animatic","final"]) {
    const pair=jobs.filter(job=>job.stage===stage);
    assert.equal(pair.length,2);
    const [old,revision]=pair;
    const records=revision.output.shotRenders;
    assert.equal(records.length,7);
    const files=[];
    for (const [i,row] of records.entries()) {
      const source=old.output.shotRenders[i];
      assert.equal(source.shotId,row.shotId);
      assert.equal(row.clip.durationSec,source.clip.durationSec);
      assert.equal(row.clip.referenceRecord.use,"recorded-not-rendered");
      assert.deepEqual(row.clip.referenceRecord,source.clip.referenceRecord);
      assert.deepEqual(row.clip.referenceRecord.images.map(r=>r.sha256).sort(),swatches.toSorted());
      const hashes={};
      for (const [name,file] of Object.entries(row.files)) {
        const original=source.files[name];
        assert.notEqual(file.path,original.path);
        const oldHash=hash(media(original.path)),newHash=hash(media(file.path));
        assert.equal(oldHash,original.sha256);
        assert.equal(newHash,file.sha256);
        if (i!==0 || name==="audio") assert.equal(oldHash,newHash);
        hashes[name]={oldHash,newHash};
      }
      if(i===0) {
        assert.ok(!row.reusedFrom);
        assert.notEqual(row.inputHash,source.inputHash);
        assert.notEqual(hashes.video.oldHash,hashes.video.newHash);
        assert.deepEqual(row.clip.speech,source.clip.speech);
      } else assert.equal(row.reusedFrom.jobId,old.id);
      files.push({shot:row.shotId,reused:Boolean(i),hashes});
    }
    const providerShots=[...new Set(costs.events.filter(e=>e.jobId===revision.id).map(e=>e.shotId))];
    assert.deepEqual(providerShots,["shot-1-1"]);
    assert.deepEqual(media(old.output.captionsPath),media(revision.output.captionsPath));
    const speech=records[0].clip.speech;
    const voices=speech.lines.map(line=>({speaker:line.source.character,voice:line.voice.voice,pitch:line.voice.pitch,
      start:line.startSample/speech.sampleRate,end:line.endSample/speech.sampleRate,pcm:line.pcmSha256}));
    assert.deepEqual(voices.map(v=>v.voice),["en-us+m3","en-us","en-us+m3"]);
    stages[stage]={files,providerShots,voices,captions:hash(media(revision.output.captionsPath))};
  }
  assert.ok(costs.events.every(e=>e.provider==="mock"&&e.total_cost_usd===0));
  assert.ok(!jobs.some(job=>["lip-sync","audio-take"].includes(job.stage)));
  const shared=jobs.filter(job=>job.stage==="sound-mix");
  assert.equal(shared.length,2);
  assert.deepEqual(shared[0].soundMix.session.cues,shared[1].soundMix.session.cues);
  const reviews=[];
  for (const [i,url] of [oldUrl,newUrl].entries()) {
    await pace();
    const name=i?"new":"old";
    console.log("Opening", name, "review on a phone viewport");
    const viewer=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    viewer.on("pageerror",error=>errors.push(error.message));
    const loading=viewer.waitForResponse(res=>res.url().includes("/api/reviews/") && res.request().method()==="GET");
    await viewer.goto(url);
    lastLoad=Date.now();
    const view=await (await loading).json();
    const expected=shared[i];
    assert.equal(view.jobId,expected.id);
    const downloaded=await fetch(origin+view.output.mp4Url);
    const checksum=hash(Buffer.from(await downloaded.arrayBuffer()));
    assert.equal(checksum,hash(media(expected.output.mp4Path)));
    if (!i) assert.equal(checksum,firstHash);
    const audio=execFileSync("ffmpeg",["-v","error","-i",join(root,"media",expected.output.mp4Path),
      "-map","0:a:0","-c:a","copy","-f","hash","-hash","sha256","-"]).toString().trim().split("=")[1];
    assert.match(audio,/^[0-9a-f]{64}$/);
    const video=viewer.locator("#review-player");
    await video.waitFor({state:"visible"});
    await video.evaluate(v=>{v.muted=true;return v.play();});
    await viewer.waitForFunction(time=>document.querySelector("#review-player").currentTime>time,i?4:1);
    const duration=await video.evaluate(v=>{v.pause();return v.duration;});
    assert.ok(Math.abs(duration-34)<.2);
    const caption=await video.evaluate(v=>v.textTracks[0].activeCues[0].text);
    assert.ok(caption.startsWith(i?"WREN":"OSWIN"));
    await viewer.locator("#review-comment-text").fill(i?"The new shot keeps the dialogue timing.":"Try a closer view for this exchange.");
    await viewer.locator("#review-comment-pin").click();
    await viewer.getByText(/Comment pinned at/).waitFor();
    await viewer.getByRole("button",{name:i?"Approve cut":"Request changes",exact:true}).click();
    await viewer.getByText(i?"Cut approved.":"Changes requested.",{exact:true}).waitFor();
    assert.ok(await viewer.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await viewer.screenshot({path:join(evidence,"0"+(5+i)+"-"+name+"-review.png"),fullPage:true});
    reviews.push({cut:name,stage:view.stage,checksum,audio,caption,duration,decision:i?"approved":"changes_requested"});
    await viewer.close();
  }
  assert.notEqual(reviews[0].checksum,reviews[1].checksum);
  assert.equal(reviews[0].audio,reviews[1].audio);
  assert.deepEqual(errors,[]);
  assert.deepEqual(media(shared[0].output.captionsPath),media(shared[1].output.captionsPath));
  const report={scene:scene.split("\n")[0],choice:selected.label,framing:selected.settings.size,lensMm:selected.settings.lensMm,
    seed:selected.seed,stages,reviews,declared:directionAfter.continuity.totals,swatches,
    referenceUse:"recorded-not-rendered",paidUsd:0,lipSync:false};
  writeFileSync(join(evidence,"verification.json"),JSON.stringify(report,null,2)+"\n");
  console.log("Verified mock shot revision and both reviews.",reviews);
} catch(error) {
  if (page) console.error((await page.locator("#studio").innerText()).slice(-800).replace(/https?:\S+/g,"[link]"));
  throw error;
} finally {
  await browser?.close();
  child.kill();
  front.close();
}
