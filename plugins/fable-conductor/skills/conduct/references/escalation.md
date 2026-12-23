# Escalation protocol (normative)

File formats — brief, report, ledger, evidence-tail rules — live in [`contracts.md`](contracts.md); this
document defines only *when* to escalate, *who* fires it, *what* it carries, and *how* the conductor adjudicates.

## Principle

Escalation is the designed path back to the conductor — the seam where a cheap, stateless model hands
judgment up the ladder, not a failure mode. (The playbook below applies to every conductor;
move 3 is for sonnet conductors, or for an opus conductor whose user asked for it — see the SKILL's
Conductor tiers section.) A haiku verifier or sonnet reviewer that escalates early, with
evidence, beats one that guesses to look unstuck. The tiering (fable → opus → sonnet → haiku) only pays
off if cheap tiers stop the instant they hit something needing judgment, not manufacture an answer.

But escalation is cheap only if *self-contained*. Every escalation must carry enough file context —
brief, report, rounds already run — that the conductor adjudicates **without re-deriving the task**: read
two or three files and rule, not reconstruct what the task was. The unit of context is the *path*, not a
paraphrase — point at the files, never restate them into `detail`.

## Triggers

Any one trigger fires exactly one escalation object (below). Firing blocks the task's dependents;
independent tasks in the wave continue.

### fix_exhaustion

**Fires when:** the adversarial reviewer returns `findings` after `maxFixLoops` fix rounds have already
run (default `maxFixLoops: 2`). The counter counts *completed* fix dispatches; the escalation fires on
the reviewer verdict following the last allowed round. (A final-round `escalate` verdict routes as the
reviewer's own declared trigger instead — it never converts to `fix_exhaustion`.)

**Detected by:** the workflow script, via its loop counter. The script owns the count — no agent
self-reports exhaustion.

### evidence_deadlock

**Fires when** either holds:
- Verifier evidence and reviewer verdict **materially contradict**: the brief's verification commands
  exited clean with passing tails, yet the reviewer cites blocker-severity contrary evidence (or the
  inverse — commands fail, reviewer passes anyway).
- An implementer fix-round **disputes a finding with evidence** and the reviewer **re-raises the same
  finding without new evidence** — a stalemate more fix rounds cannot break.

The bar is *material* contradiction over the same claim, not two agents disagreeing on tone.

**Detected by:** reviewer self-declaration (a reviewer re-raising a disputed finding with no new
evidence returns `escalate` with this trigger rather than looping) and, script-side, a pragmatic v1
heuristic: `execute-wave.js` fires this trigger when an identical finding summary survives from the
immediately prior round after a fix attempt. The script does NOT itself compare verifier tails against
reviewer verdicts — a material verifier-vs-reviewer contradiction reaches the conductor via the reviewer's
self-declaration or via the conductor reading both evidence sets at adjudication, not via script parsing.

### plan_invalidating_discovery

**Fires when:** any agent finds a brief assumption false, a required dependency missing, or an
architectural surprise that changes the *shape* of the plan (not merely one task's difficulty). The
test: would the discovery have changed the plan had it been known at Phase 3.

**Detected by:** the discovering agent itself — any role (implementer, reviewer, verifier, test author).
It stops work and returns an `escalate` verdict carrying this trigger and the evidence.

### scope_breach

**Fires when:** the task cannot be completed inside its brief's declared file scope — the work genuinely
requires touching a file the brief does not grant.

**Detected by:** the implementer. It **MUST stop and escalate rather than touch an out-of-scope file.**
Silent scope-widening is never permitted; the file scope is a hard boundary, and a breach is a planning
signal, not an obstacle to route around.

### broken_harness

**Fires when:** the brief's verification commands **cannot run at all** — missing binary, unresolvable
dependency, broken build, environment or tooling failure. Distinct from a *test failure*: a command that
runs and reports red is normal signal; the harness is broken only when the command never produces a
verdict.

**Detected by:** the verifier, distinguishing "ran and failed" (record the tail, no escalation) from
"could not run" (escalate with this trigger and the error tail).

## Escalation object

A single escalation is:

```
{ taskId, trigger, detail, reportPath, briefPath, roundsCompleted }
```

- `taskId` — the ledger id of the escalating task.
- `trigger` — one of the five ids above, verbatim.
- `detail` — one or two sentences: what fired, pointing at evidence by path/section, not a restatement.
- `reportPath`, `briefPath` — the two files the conductor reads to adjudicate; they make it self-contained.
- `roundsCompleted` — fix rounds already run, so the conductor knows how much budget is spent.

The workflow returns a wave's escalations in `escalations[]`. Tasks that **depend on** an escalated task
move to `blocked[]`; **independent** tasks continue and complete. The wave never blocks globally on one.

## Conductor adjudication playbook

The conductor works these moves **in order**, taking the first that fits — cheapest resolution first, own hands last.

### 1. Amend the brief

Most common, and the default suspicion. The brief was wrong, incomplete, or ambiguous → the conductor edits it
to fix the real defect, resets the fix counter, and redispatches next wave. Covers `scope_breach` (widen
the scope), one-brief `plan_invalidating_discovery`, and `fix_exhaustion` where the reviewer was right
and the brief under-specified the target.

### 2. Adjudicate the deadlock

For `evidence_deadlock` and stubborn `fix_exhaustion`: the conductor reads **both** evidence sets — the
verifier's tails and the reviewer's cited evidence — and rules which is correct, appending a `## fable —
round <N>` ruling to the report (per `contracts.md`), then redispatching with the ruling embedded so the
next round inherits it as settled fact.

### 3. Defer to Fable (sonnet conductors, or when the user asks)

An opus conductor skips this move and rules the escalation itself, disclosing the tier that ruled,
unless the user asked for deferral to Fable. A sonnet conductor (structure-only mode) treats deferral
as the default for any non-trivial escalation that moves 1–2 haven't resolved. **Entry test**:

- **Defer** when the ruling would set precedent beyond this task, or when both evidence sets are
  internally coherent and the disagreement is about design *intent* rather than fact.
- **Rule** trivial fact disputes yourself, and disclose the tier that ruled.

To defer, try the socket first, then park:

1. **Socket-first.** Probe for a live fable-tier peer session *at defer time* (e.g. `ListAgents`).
   Peer presence is volatile — probe at use, never bind it at Phase R or record it in the weave map.
   If a peer is present, send it the *pointer* — stream dir + the escalation's brief/report paths —
   and let it adjudicate move-2-style. **Single-writer rule:** the peer writes ONLY the escalated
   task's `report.md` (appending its `## fable — round <N>` ruling — safe because the task is
   `escalated` and its dependents `blocked`, so no live wave touches it), then signals back. The
   RESIDENT conductor writes the `escalations.md` entry with its own timestamp, updates the ledger,
   and extends `conductor_model` — the peer never touches a shared file. Peer tier is self-reported
   and unverifiable (`ListAgents` exposes names, not models): record it as `ruled via peer <name>
   (tier self-reported: fable, unverified)`, never a bare tier claim. **Evaluate the ruling, not the
   badge:** before adopting, the resident checks the peer's reasoning against both evidence sets —
   checking a proposed ruling is strictly easier than producing one. If the resident disagrees, that
   is a new conductor-level deadlock: move 6, or leave it deferred — never silent override, never
   silent adoption.
2. **Park** when no peer answers: append to `escalations.md` with outcome `deferred (awaiting
   fable-tier conductor)`, leave the task `escalated` in the ledger, and continue with unaffected
   work. Re-check for a fable-tier peer at every wave boundary while deferrals are open. Deferred
   entries are adjudicated FIRST by the next opus- or fable-tier session that resumes the stream (typically at
   the finalize handoff).

A wrong ruling at a weaker tier costs more rounds than an honest deferral — this is the same
escalating-early principle the agents follow, applied to the conductor itself. A fable-tier
conductor never uses this move; an opus one only on request.

### 4. Pull into session

The expensive last resort for one task: the conductor implements it directly in-session. Reserved
for work needing the conductor's judgment to produce at all, not merely adjudicate. The conductor
**records why** (report and `escalations.md`) so the audit trail shows a deliberate escalation of
*tier*, not a silent takeover. Sonnet conductors should reach for move 3 before this one — pulling a
judgment-hard task into a sonnet session solves nothing.

### 5. Replan the subgraph

When a `plan_invalidating_discovery` invalidates more than one brief — the graph's shape is wrong —
the conductor returns to Phase 3 for the **affected subgraph only**; untouched tasks keep their state and
evidence, and only the invalidated region is re-briefed.

### 6. Bundle a human question

**Only** for decisions the human genuinely owns — product scope, irreversible external actions, anything
the conductor cannot legitimately decide alone. The conductor **batches every pending human question into one
interaction** and never drips them. A trigger the conductor can resolve with moves 1–5 never becomes one.

## Resume semantics

- Every adjudication is appended to `escalations.md` (append-only; the conductor supplies timestamps —
  agents and the adjudicator do not stamp their own). It is the history the Phase 5 report cites.
- The next wave's `args` carry **only unfinished tasks**; blocked dependents re-enter once their blocker
  is adjudicated.
- **Fix counters reset only on brief amendment (move 1) or an embedded ruling (move 2).** A simple retry
  does **not** reset the counter — that would let a task loop forever.
- **Deferred entries (move 3) are adjudicated first on resume by an opus- or fable-tier conductor** — before any
  new wave is dispatched. A deferral is never silently dropped: it either gets a recorded adjudication
  or an explicit close in `escalations.md`.
- **The promise above is a phase-machine invariant, not aspiration:** a conductor with open deferrals
  re-checks for a live fable-tier peer at every wave boundary (socket-first, move 3), and `phase: done`
  is unreachable while any entry remains `deferred` — Phase 5 adjudicates it, hands it to a live peer,
  or closes it explicitly with recorded rationale.
- Ledger statuses in `stream.md` are updated to reflect the adjudication **before** redispatch, so the
  wave's view of task state is current when it fans out.

## Anti-patterns

- **Escalating without reading your own report first.** An agent firing an escalation must first read
  the report it points the conductor at; a dangling `reportPath` is worse than no escalation.
- **Retrying the identical dispatch hoping for different output.** The same brief + diff + findings
  yields the same result. Change the inputs (amend brief, embed ruling) or the tier — never re-roll.
- **The conductor silently fixing without recording the adjudication.** Ruling a deadlock or pulling a task in
  without an `escalations.md` entry and report section breaks the audit trail — the final report can no
  longer distinguish verified from adjudicated.
- **Treating `escalate` as shameful.** It is the protocol working as designed. A wave that never
  escalates on genuinely hard work is more suspicious than one that does.
