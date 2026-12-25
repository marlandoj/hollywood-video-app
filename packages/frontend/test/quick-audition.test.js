import {afterEach, expect, test} from "bun:test";
import {DEFAULT_DIRECTION} from "../../planner/src/direction";
import {initTakes} from "../src/takes.js";
import {Element, fire, mountDom, tree} from "./audio-studio-dom.js";

const cleanup = [];
afterEach(() => {while (cleanup.length) cleanup.pop()();});

async function audition(settings) {
  cleanup.push(mountDom());
  const create = document.createElement;
  document.createElement = tag => {
    const element = create(tag);
    if (tag === "video") Object.assign(element, {pause() {}, load() {}});
    return element;
  };
  const frame = globalThis.requestAnimationFrame, cancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  cleanup.push(() => {globalThis.requestAnimationFrame = frame; globalThis.cancelAnimationFrame = cancel;});

  const source = {id: "shot-2-1", sceneIndex: 1, prompt: "A ferry approaches."};
  const plan = {source, seed: 7011, sourceHash: "hash", settings: DEFAULT_DIRECTION,
    pictureCharacters: [{id: "c1"}], performanceLines: [{character: "JO", text: "Here we go."}]};
  const casting = {version: 7, characters: [
    {id: "c1", name: "Jo", voice: {voice: "en-gb"}, wardrobe: [{sceneNumber: null, description: "Grey hat"}, {sceneNumber: 2, description: "Yellow hat"}],
      appearance: "Auburn hair", references: [{}, {}, {}], referenceLock: {label: "Harbour", assets: [{}]}},
    {id: "c2", name: "Pat", wardrobe: []},
  ]};
  const current = {scriptVersion: 4, casting, direction: {version: 2, entries: settings ? [{source, settings}] : []}, plan: [plan]};
  const listing = {scriptVersion: 4, castingVersion: 7, directionVersion: 2, groups: []};
  const posts = [], selections = [];
  const request = async (path, options) => {
    if (path === "?shotId=shot-2-1") return structuredClone(listing);
    posts.push({path, body: options.body});
    if (path === "/quote") return {minimumEstimateUsd: 0, maximumEstimateUsd: 0.05, costCapUsd: 2, perTakeCapUsd: 1, providerPlanRevision: "approved-plan"};
    if (path === "") {
      const takes = options.body.settings.takes.map((take, index) => ({...take, id: ["take-a","take-b","take-c"][index]}));
      const takeClips = takes.map(({id, seed, label}) => ({id, seed, label, costUsd: 0, durationSec: 2.5, mode: "synthetic", mp4Url: id+".mp4"}));
      listing.groups.push({stage: "take-preview", id: "group", status: "done", checkpointShots: takes.length,
        scriptVersion: 4, castingVersion: 7, directionVersion: 2, shotTakes: {source, sourceHash: plan.sourceHash, takes}, takeClips});
      return {jobId: "group"};
    }
    if (path === "/group/adopt") return {direction: {version: 3}};
    throw new Error("Unexpected request "+path);
  };
  const parent = new Element("div");
  const panel = initTakes({parent, request, quick: true, prepare: () => {}, prepareGeneration: () => {},
    state: () => current, canEdit: () => true, assetUrl: path => path, adopted: (...args) => selections.push(args)});
  cleanup.push(() => panel.destroy());
  await panel.open(plan);
  const all = () => tree(parent);
  const estimate = async () => {
    fire(parent.querySelector("form"), "submit");
    await new Promise(resolve => setTimeout(resolve, 0));
  };
  return {
    posts, selections, estimate, listing,
    button: label => all().find(element => element.tag === "button" && element.textContent === label),
    field: label => all().find(element => element.getAttribute("aria-label") === label),
    text: () => all().map(element => element.textContent).join(" "),
  };
}

test("a quick estimate keeps the exact saved direction, cast version, anchors and dialogue settings", async () => {
  const base = {...DEFAULT_DIRECTION, size: "medium", lensMm: 46, seed: 180, previewMove: "pan-left",
    picture: [{characterId: "c1", controls: {emotion: "calm"}}], frameAnchors: {frames: [{id: "image"}]}, lines: [{index: 0, beforeMs: 15}]};
  const d = await audition(base);
  expect(d.field("Number of takes").value).toBe("2");
  expect(d.field("Take A direction").value).toBe("saved");
  expect(d.text()).toContain("Saved · Medium · 46 mm");
  expect(d.text()).toContain("Jo · Locked look “Harbour” · 1 reference image · Auburn hair · Yellow hat · Draft voice en-gb");
  expect(d.text()).not.toContain("Grey hat");
  expect(d.text()).not.toContain("Pat");
  expect(d.text()).toContain("Here we go.");
  expect(d.posts).toEqual([]);
  await d.estimate();
  expect(d.posts).toEqual([{path: "/quote", body: {stage: "take-preview", expectedScriptVersion: 4, expectedCastingVersion: 7,
    expectedDirectionVersion: 2, settings: {shotId: "shot-2-1", sourceHash: "hash", takes: [
      {label: "Take A", seed: 180, settings: base},
      {label: "Take B", seed: 181, settings: {...base, size: "close-up", lensMm: 85, seed: 181}},
    ]}}}]);
  expect(d.text()).toContain("$0.000–$0.050");
  expect(d.text()).toContain("cap including retries is $2.00");
});

test("an edit invalidates approval, and the comparison adopts only the explicitly selected direction", async () => {
  const d = await audition();
  await d.estimate();
  const stale = d.button("Approve and render drafts");
  fire(d.field("Number of takes"), "change", "3");
  fire(d.field("Take C direction"), "input", "medium");
  expect(d.button("Approve and render drafts")).toBeUndefined();
  await d.estimate();
  await stale.onclick();
  expect(d.posts.map(post => post.path)).toEqual(["/quote", "/quote"]);
  await d.button("Approve and render drafts").onclick();
  expect(d.posts[2]).toEqual({path: "", body: {...d.posts[1].body, generationApproved: true, providerPlanRevision: "approved-plan"}});
  expect(d.posts[2].body.settings.takes.map(t => t.seed)).toEqual([7011, 7012, 7013]);
  expect(d.text()).toContain("Take C · Medium · 50 mm");
  expect(d.text()).toContain("direction and seed");
  expect(d.button("Estimate final take group")).toBeUndefined();
  await d.button("Take C").onclick();
  expect(d.button("Take C").getAttribute("aria-pressed")).toBe("true");
  expect(d.selections).toEqual([]);
  await d.button("Adopt Take C direction").onclick();
  expect(d.posts.slice(3)).toEqual([{path: "/group/adopt", body: {takeId: "take-c", expectedScriptVersion: 4, expectedDirectionVersion: 2}}]);
  expect(d.selections).toEqual([[3, {takeId: "take-c", label: "Take C", shotId: "shot-2-1"}]]);
});

test("refreshing after another tab edits direction cannot rebase an older estimate", async () => {
  const d = await audition();
  await d.estimate();
  await d.button("Approve and render drafts").onclick();
  await d.estimate();
  const prior = d.button("Approve and render drafts");
  d.listing.directionVersion++;
  await d.button("Refresh take groups").onclick();
  expect(d.text()).toContain("direction changed");
  expect(d.button("Approve and render drafts")).toBeUndefined();
  await prior.onclick();
  expect(d.posts.map(post => post.path)).toEqual(["/quote", "", "/quote"]);
});
