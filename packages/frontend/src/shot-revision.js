/** A Studio revision always starts from a film render. A score or title export is
 * still the share target, but can never stand in for a source of raw shots. */
export function pictureOf(state) {
  return state.step === "rough-cut" ? state.animatic : state.picture ?? state.final;
}

export function revisionOf(job) {
  if (!job?.idempotencyKey?.startsWith(`${job.projectId}:shot-revision-`)) return null;
  return job.shotReuse?.forced?.[0] ?? null;
}

/** Follow the crew's exact parent chain. An unrelated mix or a manual edit
 * on this project must never become the source for a one-shot revision. */
export function finishedCut(jobs, picture) {
  if (!picture || picture.sequence) return {final: picture};
  const from = (source, ...steps) => jobs.findLast(job =>
    job.projectId === picture.projectId && job.status === "done" && job.output &&
    steps.some(step => job.idempotencyKey === `${picture.projectId}:crew-${step}-${source.id}`));
  const read = from(picture, "voices");
  const voiced = read?.dialogueReplacement?.sourceJobId === picture.id ? read : null;
  const source = voiced ?? picture;
  const mix = from(source, "score", "score-ambience");
  const scored = mix?.soundMix?.sourceJobId === source.id ? mix : null;
  const musicCredit = scored?.soundMix.session.cues.find(cue => cue.role === "music")?.asset.rights.credit;
  const cut = scored ?? source;
  const titles = from(cut, "titles");
  const final = titles?.pictureEdit?.sequenceId === `crew-titles-${cut.id}` ? titles : cut;
  return {picture, voiced, scored, musicCredit, final};
}

/** Open the saved plan and cast together. The workbench checks subsequent
 * take group reads against that snapshot before showing or approving drafts. */
export async function loadAudition({api, getProject, picture, shotId}) {
  const {projectId, token} = getProject();
  const check = () => {
    if (getProject()?.projectId !== projectId) throw new Error("The project changed. Reopen the shot.");
  };
  const read = async (path, {method = "GET", body} = {}) => {
    check();
    const value = await api(`/api/projects/${projectId}${path}`, {method, headers: {
      authorization: `Bearer ${token}`, "content-type": "application/json",
    }, ...(body ? {body: JSON.stringify(body)} : {})});
    check();
    return value;
  };
  const [view, cast] = await Promise.all([read("/direction"), read("/cast")]);
  const plan = view.plan.find(item => item.source.id === shotId);
  if (!plan || view.staleShotIds.includes(shotId) || picture.scriptVersion !== view.scriptVersion ||
      picture.castingVersion !== cast.casting.version || cast.scriptVersion !== view.scriptVersion ||
      view.castingRevision !== cast.casting.revision) {
    throw new Error("The shot, screenplay or cast changed. Review the saved plan before auditioning this cut.");
  }
  const request = (suffix, options) => read("/takes" + suffix, options);
  return {plan, request, prepare: check, prepareGeneration: check, state: () => ({...view, casting: cast.casting})};
}

export function revisionRequest({shotId, previewId, finalId, scriptVersion, castingVersion, directionVersion}, animatic) {
  return {
    stage: animatic ? "final" : "animatic", revisionShotId: shotId,
    sourceJobId: animatic ? finalId : previewId,
    ...(animatic ? {animaticJobId: animatic.id} : {}),
    expectedScriptVersion: scriptVersion, expectedCastingVersion: castingVersion, expectedDirectionVersion: directionVersion,
  };
}

/** Fail closed if talking to a different API build, or if the quote widens the
 * edit. A film without any previous final has to make its first final in full. */
export function checkedQuote(request, quote) {
  if (!quote?.quoteRevision || request.stage !== quote.stage || !Array.isArray(quote.freshShotIds) ||
      !Array.isArray(quote.reusedShotIds) || !quote.freshShotIds.includes(request.revisionShotId) ||
      (request.sourceJobId && quote.freshShotIds.length !== 1) ||
      ![quote.minimumEstimateUsd, quote.maximumEstimateUsd, quote.costCapUsd, quote.budgetReservedUsd].every(Number.isFinite)) {
    throw new Error("The estimate does not match this revision. Refresh the estimate before rendering.");
  }
  return {request, quote};
}

/** Only the previous crew's own approved session, with the same timing. The
 * sound route checks the asset revisions and permissions again, at zero cost. */
export function retainedSession(session, durationSec) {
  if (session.totalFrames !== Math.round(durationSec * 30) * 1600) {
    throw new Error("The length changed. Review the mix on the new timeline.");
  }
  const {dialogueGainDb, narrationGainDb, cues} = session;
  return {reviewed: true, dialogueGainDb, narrationGainDb,
    cues: cues.map(({asset, ...cue}) => ({...cue, assetId: asset.id, assetRevision: asset.revision}))};
}
