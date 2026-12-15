import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectService } from "../../api/src/index";
import { createProviderPlan } from "../../generator/src/catalog";
import { DeterministicMockProvider } from "../../generator/src/index";
import { CostLedger, OperatorReviewQueue } from "../../operator/src/index";
import { parseFountain } from "../../parser/src/index";
import { currentCasting } from "../../planner/src/casting";
import { currentDirection, directionEntry } from "../../planner/src/direction";
import { projectShots } from "../../planner/src/sequences";
import { createReusePlan } from "../../planner/src/shot-reuse";
import { createShotTakes } from "../../planner/src/takes";
import { DurableJobStore, type JobInput } from "../src/index";
import { processNextJob } from "../src/worker";

const scriptText = "INT. ROOM - DAY\n\nA lamp glows.";
const env = {HV_TOKEN_SECRET: "worker-shot-approval-fixture-32-characters", HV_ANIMATIC_PROVIDER_POOL: '["legacy-mock"]', HV_PROVIDER_POOL: '["mock"]'};
const saved = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
beforeAll(() => { Object.assign(process.env, env); });
afterAll(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

// Admission and the preview can agree even though the owner has since edited the
// project. Observe the provider itself so a failed, unbilled attempt would count.
for (const stage of ["take-preview", "take-final", "animatic", "final"] as const) {
  test(stage + " stops before provider dispatch when a shot approval goes stale in the queue", async () => {
    const root = mkdtempSync(join(tmpdir(), "hv-worker-shot-approval-"));
    const dispatch = spyOn(DeterministicMockProvider.prototype, "generate");
    try {
      const store = new DurableJobStore(join(root, "jobs.json"));
      const projects = new ProjectService(join(root, "projects.json"));
      const {token, projectId} = projects.createAnonymousProject();
      projects.editScript(token, scriptText);
      const project = projects.attestRights(token)!;
      const casting = currentCasting(projectId, project.castingHistory);
      const direction = currentDirection(projectId, project.directionHistory);
      const parsed = parseFountain(scriptText);
      const {source, sourceHash} = directionEntry(projectShots(parsed, direction, 24)[0]!, {});
      const takes = stage === "take-preview" || stage === "take-final";
      const final = stage === "final" || stage === "take-final";
      const shotTakes = takes ? createShotTakes(projectId, 1, casting, direction, parsed, {
        shotId: source.id, sourceHash, maxShots: 24,
        takes: [35, 85].map((lensMm, seed) => ({label: String(lensMm), seed, settings: {lensMm}})),
      }) : undefined;
      const input: JobInput = {
        id: "render", projectId, scriptText, scriptVersion: 1, tier: "free", stage, casting, direction, shotTakes,
        idempotencyKey: projectId + (takes ? ":takes" : ":shot-revision-" + "1".repeat(64)),
        providerPlan: createProviderPlan(final ? "final" : "animatic", 5),
        rightsAttestedAt: project.rightsAttestedAt, animaticJobId: null, animaticApprovedAt: null,
        totalFrames: takes ? 120 : 60, timeoutMs: 60000, retryPolicy: {maxRetries: 1, backoffMs: 0}, costCapUsd: 5,
      };
      if (!takes) input.shotReuse = createReusePlan(input, [], [source.id]);
      if (final) {
        store.enqueue({...input, id: "preview", idempotencyKey: "preview", stage: takes ? "take-preview" : "animatic",
          providerPlan: createProviderPlan("animatic", 5), shotReuse: undefined});
        store.setStatus("preview", "done");
        input.animaticJobId = "preview";
        input.animaticApprovedAt = projects.recordAnimaticDecision(projectId, "preview", 1, "approved", "", Date.now(), casting, direction, shotTakes)!.at;
      }
      store.enqueue(input);
      if (stage === "take-final") {
        projects.recordAnimaticDecision(projectId, "preview", 1, "changes_requested", "", Date.now(), casting, direction, shotTakes);
      } else if (stage === "animatic") {
        projects.editScript(token, scriptText + "\n\nThe light dims.");
      } else {
        projects.saveShotDirection(token, source.id, {lensMm: 65}, 0, 1, sourceHash);
      }

      const ledger = new CostLedger();
      const job = await processNextJob(store, join(root, "media"), {projects, ledger, reviewQueue: new OperatorReviewQueue()});
      expect(dispatch).not.toHaveBeenCalled();
      expect(job?.status).toBe("cancelled");
      expect(job?.cancelReason).toContain(stage === "take-final" ? "preview approval changed" : "changed after approval");
      expect(job?.checkpointShots).toBe(0);
      expect(ledger.all()).toEqual([]);
      expect(ledger.reservedUsd()).toBe(0);
    } finally {
      dispatch.mockRestore();
      rmSync(root, {recursive: true, force: true});
    }
  });
}
