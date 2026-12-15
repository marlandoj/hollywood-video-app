import {takePlayer} from "./take-player.js";
import {linePerformances} from "./performances.js";
import {pictureShotEditor,showPictureReviews} from "./picture-performance.js";
const node=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};

// The studio changes only these two direction fields and the seed. In particular,
// an automatic duration stays automatic, even on a shot with dialogue.
const views = [
  {size:"close-up",lensMm:85},
  {size:"wide",lensMm:24},
  {size:"medium",lensMm:50},
];
function viewLabel(settings) {
  const size = settings.size === "unspecified" ? "" : settings.size;
  const text = [size, settings.lensMm && settings.lensMm+" mm"].filter(Boolean).join(" · ") || "Automatic framing";
  return text[0].toUpperCase()+text.slice(1);
}
function quickCard(card, label, index) {
  const choice=node("select");
  choice.setAttribute("aria-label",label+" direction");
  card.append(choice);
  let seed;
  return {
    card,
    fill(base,plan) {
      seed=((base.seed??plan.seed??7000)+index)%2147483648;
      choice.replaceChildren(new Option("Saved · "+viewLabel(base),"saved"));
      for(const view of views) choice.append(new Option(viewLabel(view),view.size));
      const alternatives=views.filter(view=>view.size!==base.size);
      choice.value=index===0?"saved":alternatives[index-1].size;
    },
    read(base) {
      const view=views.find(option=>option.size===choice.value);
      return {label,seed,settings:{...base,...view,seed}};
    },
  };
}

// Read the same scene membership as the picture editor. References live on the
// project cast and are resolved by the server, never attached by the browser.
function showContext(parent,plan,base,casting) {
  const scene=plan.source.sceneIndex+1;
  const cast=(plan.pictureCharacters??[]).map(entry=>casting.characters.find(c=>c.id===entry.id));
  if(cast.some(c=>!c))throw new Error("The cast changed. Go back to the cut and reopen this shot.");
  const details=node("details");
  const names=cast.map(c=>c.name).join(", ") || "No assigned cast";
  const time=base.durationFrames==null?"Automatic timing":(base.durationFrames/30).toFixed(2)+" s";
  const references=c=>(c.referenceLock?.assets??c.references??[]).length;
  const count=cast.reduce((total,c)=>total+references(c),0);
  const referenceLabel=n=>n+" reference image"+(n===1?"":"s");
  details.append(node("summary",[names,count&&referenceLabel(count),time,"Saved settings"].filter(Boolean).join(" · ")));
  const direction=[viewLabel(base),base.angle!=="unspecified"&&base.angle,base.previewMove,base.cameraPath&&"Camera path",
    base.frameAnchors&&"Frame anchors",base.performance].filter(Boolean);
  details.append(node("p",direction.join(" · ")));
  for(const c of cast) {
    const wardrobe=c.wardrobe.find(item=>item.sceneNumber===scene)??c.wardrobe.find(item=>item.sceneNumber===null);
    const refs=referenceLabel(references(c));
    const look=c.referenceLock?"Locked look “"+c.referenceLock.label+"” · "+refs:refs;
    const voice=[c.voice&&"Draft voice "+c.voice.voice,c.audioVoice&&"Production voice "+c.audioVoice.voice.id].filter(Boolean);
    details.append(node("p",[c.name,look,c.appearance,wardrobe?.description,...voice].filter(Boolean).join(" · ")));
  }
  for(const line of plan.performanceLines??[])details.append(node("p",line.character+" — “"+line.text+"”"));
  parent.replaceChildren(details);
}

/** Studio and the desk use the same group, approval and adoption paths. */
export function initTakes({parent,request,prepareGeneration,prepare,state,canEdit,adopted,assetUrl,quick=false,onClose}) {
  const button=(label,action)=>{const e=node("button",label);e.type="button";e.className="secondary";e.onclick=action;return e;};
  const panel=node("section"),title=quick?node("h2","Audition this shot"):node("h3","Compare shot takes");
  const source=node("p"),summary=node("div"),status=node("p"),form=node("form"),builder=node("details"),cards=node("div");
  const quoteBox=node("div"),history=node("div"),viewer=node("div"),groupChoice=node("select"),count=node("select");
  panel.className=quick?"take-workbench quick-audition":"take-workbench";
  panel.hidden=true;
  summary.className="take-context";
  status.className="status";
  status.setAttribute("role","status");
  builder.open=true;
  builder.append(node("summary","Set up take alternatives"),form);
  cards.className="take-grid";
  groupChoice.setAttribute("aria-label","Saved take group");
  count.setAttribute("aria-label","Number of takes");
  count.append(new Option("Two takes","2"),new Option("Three takes","3"));
  count.value=quick?"2":"3";
  let opener=null,shot=null,base=null,context=null,busy=false,dirty=false,groups=[],quote=null,player=null,timer,selectedGroup=null,selectedTake="take-a",renderedKey="";const inputs=[];
  let destroyed=false,loadId=0;
  const tell=(text,error=false)=>{
    status.textContent=text;
    status.hidden=!text;
    status.dataset.state=error?"error":"success";
    if(quick){
      discard.hidden=!dirty;
      refresh.hidden=!groups.length&&!error;
    }
  };
  const allowed=()=>{if(!canEdit())throw new Error("Save or cancel the shot edit before working with takes.");};
  async function run(action){
    if(busy||destroyed)return;
    busy=true;
    const controls=[...panel.querySelectorAll("button,input,select,textarea")],disabled=controls.map(e=>e.disabled);
    controls.forEach(e=>{e.disabled=true;});
    try{return await action();}
    catch(error){tell(error.message||"The take action could not finish. Refresh and try again.",true);}
    finally{busy=false;controls.forEach((e,i)=>e.disabled=disabled[i]);}
  }
  function field(parent,caption,value,type,min,max){const label=node("label",caption),input=node("input");input.type=type;input.value=value;input.required=true;if(type==="number"){input.min=min;input.max=max;input.step="1";}else input.maxLength=80;label.append(input);parent.append(label);return input;}
  for(let i=0;i<3;i++){
    const card=node("fieldset"),label="Take "+"ABC"[i];card.append(node("legend",label));
    if(quick){
      card.hidden=i===2;
      inputs.push(quickCard(card,label,i));
      cards.append(card);
      continue;
    }
    const values={label:field(card,label+" label",label,"text"),seed:field(card,label+" seed",7000+i,"number",0,2147483647),lensMm:field(card,label+" focal length in mm",[35,50,85][i],"number",8,1000),frames:field(card,label+" duration in frames (blank = automatic)",120,"number",30,900)};
    const motionLabel=node("label",label+" storyboard motion"),motion=node("select");for(const [value,text]of [["static","Static"],["push-in","Push in"],["pull-out","Pull out"],["pan-left","Pan left"],["pan-right","Pan right"]])motion.append(new Option(text,value));motionLabel.append(motion);card.append(motionLabel);values.frames.required=false;values.motion=motion;values.lines=linePerformances(card,invalidate);values.picture=pictureShotEditor(card,invalidate);values.card=card;inputs.push(values);cards.append(card);
  }
  function clearQuote(){quote=null;quoteBox.replaceChildren();estimateButton.className="";history.hidden=!groups.length;}
  function invalidate(){dirty=true;clearQuote();tell("Take draft changed. Review a fresh estimate before rendering.");}
  count.onchange=()=>{inputs[2].card.hidden=count.value==="2";for(const input of inputs[2].card.querySelectorAll("input,select"))input.disabled=count.value==="2";invalidate();};
  form.addEventListener("input",invalidate);form.addEventListener("submit",e=>{e.preventDefault();estimateDraft();});
  const estimateButton=node("button",quick?"Estimate draft takes":"Estimate preview takes");estimateButton.type="submit";
  const intro=quick?"Step 1 of 3 · Each draft gets its own seed and keeps the cast, dialogue and timing settings.":"Step 1 of 3 · Set up two or three alternatives. Each inherits this shot’s saved framing, camera path, anchors, lighting and performance. The values below change only the take group.";
  form.append(node("p",intro),count,cards,estimateButton);
  function draft(){
    const takes=inputs.slice(0,Number(count.value)).map(v=>quick?v.read(base):({
      label:v.label.value,seed:Number(v.seed.value),
      settings:{...base,...v.lines.read(),...v.picture.read(),lensMm:Number(v.lensMm.value),
        durationFrames:v.frames.value===""?null:Number(v.frames.value),previewMove:v.motion.value},
    }));
    return {shotId:shot.source.id,sourceHash:shot.sourceHash,takes};
  }
  const versions=()=>({expectedScriptVersion:context.scriptVersion,expectedCastingVersion:context.castingVersion,expectedDirectionVersion:context.directionVersion});
  async function estimateDraft(){
    if(!form.reportValidity())return;
    await run(async()=>{
      allowed();
      if(!context)throw new Error("Refresh take groups to load the current shot first.");
      await prepare();
      tell("Estimating preview takes…");
      const body={settings:draft(),stage:"take-preview",...versions()};
      const value=await request("/quote",{method:"POST",body});
      if(!destroyed&&context)showQuote(value,body);
    });
  }
  function showQuote(value,body){
    quote=body;
    estimateButton.className="secondary";
    const heading=node(quick?"h3":"h4","Step 2 of 3 · Review generation cost");
    quoteBox.replaceChildren(heading);
    if(quick){
      player?.pause();
      builder.open=false;
      history.hidden=true;
      quoteBox.append(node("p",body.settings.takes.map(t=>t.label+" · "+viewLabel(t.settings)+" · seed "+t.seed).join(" / ")));
    }
    const range=value.minimumEstimateUsd===value.maximumEstimateUsd?"":"–$"+value.maximumEstimateUsd.toFixed(3);
    quoteBox.append(node("p","Estimated provider cost $"+value.minimumEstimateUsd.toFixed(3)+range+". The group cap including retries is $"+value.costCapUsd.toFixed(2)+". Each take is capped at $"+value.perTakeCapUsd.toFixed(2)+"."));
    const label=body.stage==="take-final"?"Approve and render final takes":quick?"Approve and render drafts":"Render preview takes";
    const check=()=>{
      if(destroyed||body!==quote||!context)throw new Error("The take settings changed. Review a fresh estimate.");
    };
    const start=button(label,()=>run(async()=>{
      allowed();
      check();
      tell("Submitting the approved takes…");
      await prepareGeneration();
      check();
      if(body.stage==="take-final"){
        await request("/"+body.animaticJobId+"/decision",{method:"POST",body:{decision:"approved"}});
        check();
      }
      const admitted=await request("",{method:"POST",body:{...body,providerPlanRevision:value.providerPlanRevision,generationApproved:true}});
      selectedGroup=admitted.jobId;
      selectedTake="take-a";
      clearQuote();
      dirty=false;
      builder.open=false;
      tell("Step 3 of 3 · Take group queued. Each alternative will appear here when the group finishes.");
      await load();
    }));
    start.className="";
    quoteBox.append(start);
    tell(quick?"":"Estimate ready. Review the cap before rendering.");
    // A repeated Enter on Estimate must never activate the approval button.
    if(quick){heading.tabIndex=-1;heading.focus();}
  }
  function showGroup(){player?.destroy();player=null;viewer.replaceChildren();const job=groups.find(j=>j.id===groupChoice.value);if(!job)return;selectedGroup=job.id;
    renderedKey=job.id+":"+job.status+":"+job.checkpointShots;
    if(quick&&job.status==="done")viewer.append(node("h3","Step 3 of 3 · Compare drafts and choose a take"));
    else viewer.append(node("p",(job.stage==="take-preview"?"Preview":"Final")+" group · direction "+job.directionVersion+" · "+job.status+" · "+job.checkpointShots+" / "+job.shotTakes.takes.length+" takes completed"));
    if(job.status!=="done"){viewer.append(node("p",job.failureReason||job.cancelReason||"Generation is in progress. You can refresh this group without changing your draft."));return;}
    // HV-029-04: a finished group whose cast permission has been withdrawn
    // keeps its clip rows and loses their private media links.
    if(job.mediaUnavailable||!job.takeClips.length||job.takeClips.some(clip=>!clip.mp4Url)){viewer.append(node("p",job.mediaUnavailable||"This take group is no longer available."));return;}
    const adopt=button("Adopt selected take direction",()=>run(async()=>{
      allowed();
      if(dirty)throw new Error("Render or discard your edited take draft before adopting a result.");
      if(!context||selectedGroup!==job.id)throw new Error("Refresh the take group before choosing a direction.");
      const {id:takeId,label}=job.takeClips.find(c=>c.id===selectedTake);
      const body={takeId,expectedScriptVersion:context.scriptVersion,expectedDirectionVersion:context.directionVersion};
      player?.pause();
      tell("Saving "+label+" direction…");
      await prepare();
      if(destroyed||!context||selectedGroup!==job.id)return;
      const result=await request("/"+job.id+"/adopt",{method:"POST",body});
      if(quick){
        destroy();
        return adopted(result.direction.version,{shotId:job.shotTakes.source.id,takeId,label});
      }
      await adopted(result.direction.version);
      await load();
      tell("Adopted "+label+" as direction version "+result.direction.version+". Create a new full-film preview to review this choice in the cut.");
    }));
    const clips=quick?job.takeClips.map(clip=>({...clip,directionLabel:viewLabel(job.shotTakes.takes.find(t=>t.id===clip.id).settings)})):job.takeClips;
    player=takePlayer({parent:viewer,clips,assetUrl,compact:quick,selected:selectedTake,select:id=>{
      selectedTake=id;
      if(quick)adopt.textContent="Adopt "+clips.find(clip=>clip.id===id).label+" direction";
    }});
    showPictureReviews(viewer,job);
    viewer.append(node("p","Adoption saves the selected direction and seed. The new cut renders this shot again. The clip stays in take history."));
    const actions=node("div");actions.className="result-actions";
    if(quick)adopt.className="";
    actions.append(adopt);
    if(!quick&&job.stage==="take-preview")actions.append(button("Estimate final take group",()=>run(async()=>{allowed();if(dirty)throw new Error("Render or discard the take draft before reviewing a saved group.");await prepare();player?.pause();const settings={shotId:job.shotTakes.source.id,sourceHash:job.shotTakes.sourceHash,takes:job.shotTakes.takes.map(({label,seed,settings})=>({label,seed,settings}))},body={settings,stage:"take-final",animaticJobId:job.id,...versions()};
      if(job.scriptVersion!==context.scriptVersion||job.castingVersion!==context.castingVersion||job.directionVersion!==context.directionVersion)throw new Error("The screenplay, cast or direction changed. Start a new preview take group before final rendering.");showQuote(await request("/quote",{method:"POST",body}),body);})));viewer.append(actions);
  }
  groupChoice.onchange=()=>{clearQuote();showGroup();};
  /**
   * HV-039-08: the status check runs beside the creator, not in their way. It used to go through
   * `run`, which disabled every control in the panel and set `busy` for each 2.5-second check. While
   * a group rendered, that dropped keystrokes typed into the take draft every 2.5 seconds and moved
   * focus off a disabled field. A click on Estimate, Render or Adopt that landed during a check was
   * refused by `if(busy)return` with nothing said. The check now changes only what it reports, and
   * waits while the creator's own action runs.
   */
  let checking=false;
  const poll=()=>{clearTimeout(timer);if(panel.hidden)return;timer=setTimeout(async()=>{if(busy||checking)return poll();checking=true;try{await load(false);}catch(error){tell((error.message||"The take status check failed.")+" Use Refresh take groups to try again.",true);}finally{checking=false;}},2500);};
  // HV-039-18: a reply for a shot the creator has since left is dropped, so it cannot draw its
  // groups under the shot they switched to.
  async function load(refreshPlayer=true){
    clearTimeout(timer);
    if(!shot||destroyed)return;
    const id=++loadId,asked=shot,result=await request("?shotId="+encodeURIComponent(asked.source.id));
    if(id!==loadId||shot!==asked||panel.hidden)return;
    const {scriptVersion,castingVersion,directionVersion}=result;
    if(quick){
      // A status check must never silently rebase a draft from another tab's edit.
      const current=state();
      if(scriptVersion!==current.scriptVersion||castingVersion!==current.casting.version||directionVersion!==current.direction.version){
        context=null;
        clearQuote();
        player?.destroy();
        player=null;
        history.hidden=true;
        throw new Error("The screenplay, cast or direction changed. Go back to the cut and open this shot again.");
      }
    }
    context={scriptVersion,castingVersion,directionVersion};
    groups=quick?result.groups.filter(job=>job.stage==="take-preview"&&job.scriptVersion===scriptVersion
      &&job.castingVersion===castingVersion&&job.directionVersion===directionVersion&&job.shotTakes.sourceHash===shot.sourceHash):result.groups;
    // The same groups in the same order keep their options, so an open list is not closed under the
    // pointer by a status check; only a label whose words changed is written.
    const labels=groups.map(job=>(job.stage==="take-preview"?"Preview":"Final")+" · "+job.status+" · "+job.id.slice(0,8)),options=[...groupChoice.children];
    if(options.length===groups.length&&options.every((option,i)=>option.value===groups[i].id))options.forEach((option,i)=>{if(option.textContent!==labels[i])option.textContent=labels[i];});
    else{groupChoice.replaceChildren();groups.forEach((job,i)=>groupChoice.append(new Option(labels[i],job.id)));}
    groupChoice.value=groups.find(j=>j.id===selectedGroup)?.id??groups[0]?.id??"";
    groupLabel.hidden=quick&&groups.length<2;
    history.hidden=!groups.length||(quick&&Boolean(quote));
    const selected=groups.find(j=>j.id===groupChoice.value);
    if(refreshPlayer||!selected||renderedKey!==selected.id+":"+selected.status+":"+selected.checkpointShots)showGroup();
    if(!panel.hidden&&groups.some(j=>["queued","running"].includes(j.status)))poll();
    if(!dirty&&!quote&&selected){
      if(quick)tell("");
      else if(selected.status==="done")tell("Step 3 of 3 · Take group ready. Compare the results, then adopt your selected direction.");
    }
  }
  function reset(plan){
    shot=plan;
    const current=state();
    base=structuredClone(current.direction.entries.find(e=>e.source.id===plan.source.id)?.settings??plan.settings??current.defaults);
    source.textContent=plan.source.id+(quick?" · ":": ")+plan.source.prompt;
    if(quick){
      showContext(summary,plan,base,current.casting);
      inputs.forEach(v=>v.fill(base,plan));
    }else {
      inputs.forEach((v,i)=>{v.label.value="Take "+"ABC"[i];v.seed.value=String(((base.seed??7000)+i)%2147483648);v.lensMm.value=String([35,50,85][i]);v.frames.value=String(base.durationFrames??(plan.performanceLines?.length?"":Math.round(plan.durationSec*30)));v.motion.value=base.previewMove??"static";v.lines.fill(base,plan);v.picture.fill(base,plan);});
    }
    dirty=false;
    clearQuote();
  }
  function destroy(){
    destroyed=true;
    loadId++;
    clearTimeout(timer);
    player?.destroy();
    player=null;
    panel.hidden=true;
  }
  const toolbar=node("div");
  toolbar.className="result-actions";
  const refresh=button("Refresh take groups",()=>run(async()=>{
    await load();
    tell("Take groups refreshed. Your draft is unchanged.");
  }));
  const discard=button("Discard take draft",()=>{
    if(busy)return;
    const plan=state().plan.find(p=>p.source.id===shot?.source.id);
    if(plan){
      reset(plan);
      tell("Take draft reset from the saved shot direction.");
    }
  });
  toolbar.append(refresh,discard,button(quick?"Back to cut":"Close take comparison",()=>{
    if(busy)return;
    if(quick){destroy();return onClose?.();}
    player?.pause();
    panel.hidden=true;
    clearTimeout(timer);
    // HV-039-16: return focus to the control that opened the panel.
    if(opener?.isConnected&&!opener.disabled)opener.focus();
  }));
  const groupLabel=node("label","Saved take group");
  groupLabel.append(groupChoice);
  history.append(groupLabel,viewer);
  if(quick)panel.append(title,source,summary,builder,quoteBox,history,status,toolbar);
  else panel.append(title,source,toolbar,builder,quoteBox,history,status);
  parent.append(panel);
  return {
    get unsaved(){return busy||dirty;},
    pause(){player?.pause();clearTimeout(timer);},
    destroy,
    async open(plan){
      if(busy||destroyed)return;
      if(!panel.contains(document.activeElement))opener=document.activeElement;
      panel.hidden=false;
      if(dirty&&shot?.source.id!==plan.source.id){
        tell("Render or discard this take draft before switching source shots.",true);
        return;
      }
      await run(async()=>{
        allowed();
        if(!shot||shot.source.id!==plan.source.id)reset(plan);
        if(quick)tell("");
        await load();
        if(quick&&groups.length&&!dirty)builder.open=false;
        else if(!quick)tell(dirty?"Your take draft is preserved.":"Adjust alternatives, then estimate their preview cost.");
      });
      if(!destroyed){title.tabIndex=-1;title.focus();}
    },
  };
}
