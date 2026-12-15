import type { PersistedProject, Project } from "../../api/src/index";
import { BudgetError } from "../../operator/src/index";
import type { Job } from "../../queue/src/index";
import { castingMatches, currentCasting } from "./casting";
import { currentDirection, directionMatches } from "./direction";
import { isFilmStage, isTakeStage } from "./render-stage";

export const SHOT_REVISION_PREFIX = "shot-revision-";

/** Only take groups and the studio's quoted revisions have this extra dispatch gate. */
export function needsShotApproval(job: Job): boolean {
  return isTakeStage(job.stage) || (isFilmStage(job.stage) && job.idempotencyKey.startsWith(job.projectId + ":" + SHOT_REVISION_PREFIX));
}

/**
 * A job and its preview can still agree after the owner edits the project or changes
 * their decision. Check the project again before each attempt, including failover.
 * BudgetError stops both the provider router and the worker from retrying a stale hold.
 */
export function assertShotApproval(job: Job, project: Project | PersistedProject | null | undefined, now: number): void {
  if (!project || project.id !== job.projectId || !project.rightsAttestedAt || !(Date.parse(project.deleteAfter) > now))
    throw new BudgetError("Current project permission is unavailable. Review your project before rendering.");
  const script = Array.isArray(project.versions) ? project.versions.at(-1) : project.versions.latest();
  const casting = currentCasting(project.id, project.castingHistory);
  const direction = currentDirection(project.id, project.directionHistory);
  if (script?.version !== job.scriptVersion || script.text !== job.scriptText
    || !castingMatches(job.casting, casting) || !directionMatches(job.direction, direction))
    throw new BudgetError("The screenplay, cast or shot direction changed after approval. Review a new estimate before rendering.");

  if (job.stage !== "final" && job.stage !== "take-final") return;
  const approval = project.animaticApprovals.find(value => value.animaticJobId === job.animaticJobId);
  if (!approval || approval.decision !== "approved" || approval.currentFilmReview || approval.livingScriptReview
    || approval.scriptVersion !== job.scriptVersion || approval.takeRevision !== job.shotTakes?.revision
    || approval.castingVersion !== casting.version || approval.castingRevision !== casting.revision
    || approval.directionVersion !== direction.version || approval.directionRevision !== direction.revision)
    throw new BudgetError("The preview approval changed. Review and approve the current preview before rendering.");
}
