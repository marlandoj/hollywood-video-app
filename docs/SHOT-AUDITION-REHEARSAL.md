# Shot audition rehearsal

## Design reference

I checked IV Studio's [published v1.2.7 release](https://github.com/hollisorg/iv-studio/releases/tag/v1.2.7)
and its tagged source separately from [main at 13b9091](https://github.com/hollisorg/iv-studio/tree/13b909127fc60c85119658146ef2c9d3121c54b9).
This was a source review. I did not run the packaged installers.

| Evidence in v1.2.7 | Adaptation in Rough Cut |
| --- | --- |
| [Role, appearance, wardrobe and voice](https://github.com/hollisorg/iv-studio/blob/v1.2.7/src/renderer/src/components/Projects.jsx#L985-L1100) | Resolve the saved scene cast, reference locks and voice choices from the project on opening a shot. |
| [Two or three alternatives](https://github.com/hollisorg/iv-studio/blob/v1.2.7/src/renderer/src/components/Projects.jsx#L2201-L2207), [reopening a board](https://github.com/hollisorg/iv-studio/blob/v1.2.7/src/renderer/src/components/Projects.jsx#L2829-L2842) and [comparison](https://github.com/hollisorg/iv-studio/blob/v1.2.7/src/renderer/src/components/Projects.jsx#L3034-L3063) | Open the existing take workbench directly from Studio with two defaults and one optional alternative. Keep advanced controls on the desk. |
| [Finishing a selected candidate](https://github.com/hollisorg/iv-studio/blob/v1.2.7/src/service/productions.js#L2339-L2363) | Adopt settings and seed, price one fresh shot and copy verified media for the others. Keep preview and final approvals separate. |

The project UI was already in the tagged release. Later
[storyboard service changes on main](https://github.com/hollisorg/iv-studio/compare/v1.2.7...13b909127fc60c85119658146ef2c9d3121c54b9),
including handling people outside the frame, were excluded from the release assessment.
The implementation uses Rough Cut's own code, assets, crew and provider paths.

## Repeat the local check

Use Linux with Node 22 or later, Bun, Chromium, FFmpeg and eSpeak NG. From the
repository root, install the browser driver outside the project. Set
`CHROMIUM_PATH` if Chromium is outside `/usr/bin/chromium`.

```sh
bun install --frozen-lockfile
driver=$(mktemp -d)
npm install --prefix "$driver" playwright-core@1.66.0
NODE_PATH="$driver/node_modules" node scripts/shot-audition-smoke.mjs "$driver/evidence"
```

The script starts a fresh API, worker and same-origin frontend on loopback.
Only the mock pools, local temporary voices and local sound tools are enabled.
It strips provider credentials, disables environment file loading and leaves
Studio lip-sync off. The cold browsers share an IP, so the script spaces out
page loads under the existing request limit. Allow several minutes. The
evidence directory contains screenshots and `verification.json`. No bearer
tokens or review URLs belong in the evidence. Temporary project files live
under the system temporary directory.

## What the run exercises

The original [workshop scene from The Tide Clock](evidence/release-3/scripts/feature.fountain#L49-L72)
is part of the [fictional rehearsal material](loop/increments/HV-030-31.md#L31-L38).
The fixture uses owner APIs to prepare two locked wardrobe swatches and set
shot durations. The creator enters the screenplay, attests rights, uses the
stand-in crew and approves the cast, storyboard and original final in Studio.
The reel planner assigns the three lines to the opening ten-second shot.
Six four-second beats follow, for 34 seconds in all.

The creator opens shot 1 from the board and returns, makes and shares a film,
then opens the same shot below the current cut. Three drafts play together.
The creator selects Take B, a close-up at 85 mm, and adopts its direction.
The check counts jobs before each approval, approves the revised preview,
reloads the project, approves the revised final and shares that version.

| Check | Evidence and limits |
| --- | --- |
| Selective generation | Only `shot-1-1` reached the mock provider in each revision. The six remaining videos and their recorded companion files matched their original SHA-256 hashes at independent paths in each stage. The draft stayed in take history. |
| Identity and wardrobe | Wren's scarf and apron, Oswin's loupe and both locked swatches stayed in the declared cast. The continuity check reported a missing frame handoff note. Mock footage showed text and color slates. It provided no evidence of face, costume or mouth movement. |
| Dialogue and timing | Oswin spoke twice with the low US preset and Wren once with the plain US preset at pitch 65. The higher Wren line was audible between the two lower lines. Speech sounded synthetic. The line sample ranges, WAV bytes and separate WebVTT captions matched across revisions. The local music and ambience mix used the original asset revisions. |
| Review | Two independent Chromium sessions at 390 × 844 opened the original and revised expiring links after the edit. Both players advanced and displayed captions. The reviewer pinned comments, requested changes on the old cut and approved the new one. Each signed MP4 matched its own stored cut. This is viewport emulation. |

An earlier trial with the bright `en-us+f3` preset preserved the line and
sample range while its breath effect changed the waveform. Fresh temporary
speech can vary. Exact copying applies to verified reused files. The rehearsal
uses a separate caption track because the sound session requires a clean
picture. The optional title renderer was unavailable locally.

## Remaining validation

Live validation needs an explicitly approved run and budget, a permitted
provider configuration and cleared picture and voice references. Review
actual face and wardrobe continuity, shot framing, voice quality and line
timing. For a separately approved [lip-sync](LIP-SYNC.md) run, apply a saved
voice take and review the speaker, source window and hold before dispatch.
Inspect mouth alignment and the untouched frames on a real phone.

This rehearsal covers local storage and mock rendering. Private staging
acceptance still needs the target environment and operator review. Public
release remains subject to [the roadmap](ROADMAP.md) and ADR-0020, including
name clearance, legal review, beta, load and security testing and launch approval.
