# AI-use disclosure — FootballOS Module 7 prototype

**Submitted by:** the student (course: Developing AI Solutions, MPIM 6750, Georgetown University)
**Date:** October 15, 2026

## What AI was used for

- **Code implementation.** An AI coding assistant (Claude, Anthropic, used through Claude
  Code) wrote and edited the TypeScript, React, CSS and test code in this repository from a
  detailed written brief, extending the existing FootballOS prototype. The assistant read the
  prior prototype source, the FootballOS product documents in the project folder, and the
  Module 7 readings before making changes.
- **Documentation.** The same assistant drafted the README, this disclosure, the design
  rationale, the usability protocol, and the change-and-verification summary. The design
  rationale cites only sources whose text was actually read in this session; the Norman
  chapters listed in the module were not available and are not cited.
- **Automated verification.** The assistant ran the project's type check, unit and
  integration tests, and production build, and drove the running application in a browser to
  check the workflow and the trust behaviours described in the verification summary.

## Second session (October 24, 2026): landing page, demo mode, deployment

A second session with the same assistant added the grader-facing landing page, hash-based
entry routes, demo mode, the resume control, twelve tests, the GitHub Pages deployment
workflow, the document updates in this folder and the Module 7 submission description,
working from a written brief that fixed the honesty, trust, accessibility and palette
constraints in advance. The assistant ran the type check, the test suite and the production
build before and after the changes, walked the landing page in a browser at desktop and
phone widths (checking heading order, keyboard-reachable controls, and horizontal
overflow), and searched the repository for names, e-mail addresses and phone numbers
before it was published. The student reviewed the landing-page copy against the design
rationale, decided which GitHub repository to publish from and made it public, authorised
the deployment, and is responsible for the submitted description.

## Third session (October 24, 2026): review findings

A third session with the same assistant worked from a written set of review findings:
it corrected the practice-focus fallback (four distinct states; the Grade 1 / "AI misread"
case now yields "Clarify the coaching issue"), separated the research entry path from the
landing page and removed numeric anchors from the baseline form, made demo sessions carry
no baseline at all, replaced latest-visit review timing with accumulated review intervals,
gated the timing comparison, reordered the play-review screen with expandable help, added
regression tests, and updated these documents. It ran the type check, the test suite and
the production build and drove the application in a browser; what it could and could not
verify is listed in the verification summary. The student reviewed and is responsible for
the result.

## Module 13 update (November 2026): what changed

This section was drafted by the assistant from the repository history and the session records, and the student
is responsible for confirming it is complete.

- **AI in the product (integration branch).** The app now calls an open-source vision model, Qwen3-VL instruct (4B by
  default, 8B for the Module 13 demo), through Ollama. It proposes play labels from video frames and proposes
  concepts from playbook pages. Output is advisory: coaches accept, correct or reject each label, the model may
  abstain, and the provenance panel shows the model, frames, tokens and seconds. For the demo the model runs on a
  rented GPU server reached through an SSH tunnel, and only the credited fixture clips are intended to go there
  (decision D-016). On 2026-11-29 label inference was run live once, on one fixture clip, with the
  `qwen3-vl:8b-instruct` build (decision D-019; the `qwen3-vl:8b` build produced no labels). The 12 proposals were
  not reviewed, no accuracy has been measured, and the playbook model step has not been run live.
- **Code and documentation.** The AI coding assistant (Claude Code) continued to write and edit the code, tests
  and documents on the integration branch, including the November changes recorded in `git log` and in decisions
  D-014 to D-018: removing demo modes, the approval-history and unsaved-work changes, and the Module 13 defect,
  accessibility, test and documentation fixes, and (2026-11-29, a Mac session) the MFA enrollment QR code and
  the schedule import from Excel, PDF and CSV files, including a small QR encoder and a small `.xlsx` reader it
  wrote in the repository. It checked that encoder against macOS's built-in QR
  detector, and the student then scanned the code with Google Authenticator and completed enrollment. In the Module 13 cloud sessions it ran the type check, the unit tests,
  the build and a headless-browser sweep (overflow, axe-core and tap-target checks at four widths) and used one
  sub-agent to write the sweep script.
- **Simulated staff reviews.** Independent AI review agents (`tools/review-agents`) produced the round-one and
  round-two staff reviews that the iteration-1 changes respond to. They are simulated personas, not coaches. No
  real coach has used the product, and nothing in the repository presents these reviews as coach evidence.

## Parallel coding agents (December 5, 2026)

On 2026-12-05 several Claude Code coding agents were started at once from a local kanban board. Tool approvals were
required at first, but the approval prompts expired and the first commands were denied, so the owner switched the
board agents to run without permission prompts. Each agent worked one backlog item in its own isolated, temporary
git worktree, on a separate `vk/*` branch cut from `integration`, and has no push rights. The agents built and
tested code and documents on those branches, including this update. The owner reviews every branch before anything
merges and decides what merges. Agents did not independently review each other's work.

**No model other than Ollama runs inside the product.** Claude is a development tool only: it writes and tests
code. The product has no Claude or OpenAI adapter and no demo or mock mode (decision D-015). Its only model provider
is a local Ollama server.

## What AI was not used for

- **The Module 7 prototype (branch `main`) contains no AI.** The integration branch does; see the Module 13 update below. In the Module 7 prototype every "candidate grade", confidence label, rationale,
  evidence note, film-quality read and storyboard frame is hand-authored data. No model is
  called at runtime and nothing is sent anywhere.
- **No usability sessions were run or simulated.** The protocol is a plan. No participants,
  quotations, findings or improvements were invented.
- **No accuracy or time-saving results were generated.** The prototype states that model
  accuracy was not evaluated, and its timing comparison is labelled as illustrative.

## Human review and judgment

Consistent with Moran and Nielsen's (2023) advice to use AI as an assistant while keeping
human judgment in the loop, the student is responsible for the submission: reviewing the
code and documents, running the application, deciding what to keep, and confirming that the
claims in the documents match the behaviour of the application. Anything the assistant could
not verify is listed as unverified in the change-and-verification summary rather than claimed.

## Reference

Moran, K., & Nielsen, J. (2023, November 3). *AI for UX: Getting started*. Nielsen Norman
Group. https://www.nngroup.com/articles/ai-ux-getting-started/
