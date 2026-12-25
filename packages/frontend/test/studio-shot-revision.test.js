import {expect, test} from "bun:test";
import {createStudioFlow} from "../src/studio.js";
import {checkedQuote, finishedCut, loadAudition, retainedSession} from "../src/shot-revision.js";

const owner = {projectId: "p", token: "owner"};
const preview = {projectId: "p", stage: "animatic", id: "board", status: "done", scriptVersion: 1,
  castingVersion: 3, directionVersion: 7, output: {}, shotRenders: [{shotId: "s1"}, {shotId: "s2"}]};
const film = {...preview, stage: "final", id: "film", animaticJobId: preview.id};
const next = {...preview, id: "next", directionVersion: 8, idempotencyKey: "p:shot-revision-new", shotReuse: {forced: ["s1"]}};
const choice = {shotId: "s1", label: "Take B"};
const session = {totalFrames: 96000, dialogueGainDb: -2, narrationGainDb: 0, cues: [
  {role: "music", asset: {id: "a", revision: "v1", rights: {credit: "Composer"}}},
]};
const score = {...film, stage: "sound-mix", id: "mix", soundMix: {sourceJobId: "film", session},
  idempotencyKey: "p:crew-score-ambience-film"};

function studio(jobs, options = {}) {
  const calls = [];
  const api = async (url, {method = "GET", body} = {}) => {
    const path = url.replace("/api/projects/p", "");
    const value = body && JSON.parse(body);
    calls.push({method, path, value});
    switch (path) {
      case "": return {jobs, script: "INT. ROOM - DAY"};
      case "/spend": return {spentUsd: 0, heldUsd: 0, capUsd: 40};
      case "/jobs/quote": return {stage: value.stage, quoteRevision: "quote-" + value.stage,
        minimumEstimateUsd: 1, maximumEstimateUsd: 2, costCapUsd: 4, budgetReservedUsd: 3,
        freshShotIds: value.sourceJobId && !options.widen ? ["s1"] : ["s1", "s2"], reusedShotIds: value.sourceJobId ? ["s2"] : []};
      case "/animatic/decision": return {};
      case "/jobs":
        if (options.stale) throw new Error("The direction changed");
        return {jobId: value.stage};
      case "/api/jobs/animatic": return next;
      case "/api/jobs/final": return {...next, stage: "final", id: "new-film", animaticJobId: next.id};
      case "/dialogue/new-film": return method === "GET" ? {lines: [{shotId: "s1", index: 0, sourceHash: "text",
        auditions: [{jobId: "other", revision: "unselected"}, {jobId: "approved", revision: "pinned", unavailable: options.unavailable}]}]} : {jobId: "voice"};
      case "/api/jobs/voice": return {...film, stage: "dialogue-replacement", id: "new-voice"};
      case "/sound-mixes/new-film": return method === "GET" ? {durationSec: 2} : {jobId: "score"};
      case "/api/jobs/score": return {...score, id: "new-mix"};
      case "/graphics": return {rendering: {available: false}};
      default: throw new Error("Unexpected request to " + path);
    }
  };
  return {flow: createStudioFlow({api, getProject: () => owner}), calls,
    submissions: () => calls.filter(call => call.method === "POST" && call.path !== "/jobs/quote")};
}

test("adoption only quotes, a preview requires its own approval, and a reloaded final keeps the original mix", async () => {
  const {flow, submissions} = studio([preview, film, score]);
  expect((await flow.resume()).final.id).toBe("mix");
  await flow.adopted(8, choice);
  expect(flow.state.estimate.request.sourceJobId).toBe("board");
  expect(submissions()).toEqual([]);
  await flow.approveRevision();
  expect(submissions().map(c => c.path)).toEqual(["/jobs"]);
  expect(submissions()[0].value).toMatchObject({sourceJobId: "board", generationApproved: true, quoteRevision: "quote-animatic"});
  await expect(flow.approveRoughCut()).rejects.toThrow("revision estimate");
  const reopened = studio([preview, film, score, next]);
  const state = await reopened.flow.resume();
  expect(state.estimate.request).toMatchObject({revisionShotId: "s1", animaticJobId: "next", sourceJobId: "film", expectedDirectionVersion: 8});
  expect(reopened.submissions()).toEqual([]);
  await reopened.flow.approveRevision();
  const sent = reopened.submissions();
  expect(sent.map(c => c.path)).toEqual(["/animatic/decision", "/jobs", "/sound-mixes/new-film"]);
  expect(sent[0].value).toEqual({animaticJobId: "next", decision: "approved"});
  expect(sent[1].value).toMatchObject({stage: "final", generationApproved: true, quoteRevision: "quote-final"});
  expect(sent[2].value.session.cues).toEqual([{role: "music", assetId: "a", assetRevision: "v1"}]);
  expect(reopened.flow.state.final.id).toBe("new-mix");
  expect(reopened.flow.state.picture.id).toBe("new-film");
  expect(reopened.calls.map(c => c.path)).not.toContain("/audio-takes");
  expect(reopened.calls.map(c => c.path)).not.toContain("/music-cues");
});

test("a rejected edit consumes approval and leaves the earlier cut available without another submission", async () => {
  const {flow, submissions} = studio([preview, film, score], {stale: true});
  await flow.resume();
  await flow.adopted(8, choice);
  await expect(flow.approveRevision()).rejects.toThrow("changed");
  await expect(flow.approveRevision()).rejects.toThrow("estimate");
  expect(flow.returnToCut().final.id).toBe("mix");
  expect(submissions()).toHaveLength(1);
});

test("a first final needs an explicit full estimate, an existing final refuses any widening", async () => {
  const {flow, submissions} = studio([preview]);
  await flow.resume();
  await flow.adopted(8, choice);
  await flow.approveRevision();
  const {quote, request} = flow.state.estimate;
  expect(request.sourceJobId).toBeNull();
  expect(quote.freshShotIds).toEqual(["s1", "s2"]);
  expect(submissions()).toHaveLength(1);
  expect(() => checkedQuote({...request, sourceJobId: "film"}, quote)).toThrow("estimate");
  const previous = studio([preview, film], {widen: true});
  await previous.flow.resume();
  await expect(previous.flow.adopted(8, choice)).rejects.toThrow("estimate");
  expect(previous.submissions()).toEqual([]);
});

test("resume only follows the exact voice, score and title chain and refuses an incompatible timeline", () => {
  const voiced = {...film, id: "voice", idempotencyKey: "p:crew-voices-film", dialogueReplacement: {sourceJobId: "film"}};
  const mixed = {...score, idempotencyKey: "p:crew-score-voice", soundMix: {sourceJobId: "voice", session}};
  const title = {...film, id: "title", idempotencyKey: "p:crew-titles-mix", pictureEdit: {sequenceId: "crew-titles-mix"}};
  expect(finishedCut([voiced, score, title], film).final).toBe(voiced);
  expect(finishedCut([voiced, mixed, title], film)).toMatchObject({voiced, scored: mixed, final: title, musicCredit: "Composer"});
  expect(() => retainedSession(session, 3)).toThrow("length changed");
});

test("the cast and board must belong to the same project snapshot before an audition opens", async () => {
  let current = owner;
  const api = async path => path.endsWith("/cast") ? {scriptVersion: 1, casting: {version: 3, revision: "new"}} :
    {scriptVersion: 1, castingRevision: "old", staleShotIds: [], plan: [{source: {id: "s1"}}]};
  const context = {api, getProject: () => current, picture: film, shotId: "s1"};
  await expect(loadAudition(context)).rejects.toThrow("cast changed");
  const opening = loadAudition(context);
  current = {projectId: "other"};
  await expect(opening).rejects.toThrow("project changed");
});

test("a revision reuses the approved read by ID and never orders or substitutes a missing voice", async () => {
  const voice = {...film, id: "voice", stage: "dialogue-replacement", idempotencyKey: "p:crew-voices-film",
    dialogueReplacement: {sourceJobId: "film", edits: [{audition: {jobId: "approved"}}]}};
  for (const unavailable of [false, true]) {
    const {flow, calls, submissions} = studio([preview, film, voice, next], {unavailable});
    await flow.resume();
    await flow.approveRevision();
    expect(calls.some(c => c.path.includes("audio-takes") || c.path.includes("lip-sync"))).toBe(false);
    const edits = submissions().filter(c => c.path === "/dialogue/new-film").flatMap(c => c.value.edits);
    if (unavailable) {
      expect(edits).toEqual([]);
      expect(flow.state.final.id).toBe("new-film");
      expect(flow.state.finishNotes.join(" ")).toContain("retained voice is unavailable");
    } else {
      expect(edits).toEqual([{shotId: "s1", index: 0, sourceHash: "text", auditionJobId: "approved", auditionRevision: "pinned"}]);
      expect(flow.state.final.id).toBe("new-voice");
    }
  }
});
