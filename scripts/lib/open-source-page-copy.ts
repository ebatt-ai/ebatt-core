/**
 * The text of /open-source, held apart from the page so that a check can disagree with it
 * (issue #3381). Read by src/__tests__/app/open-source-page.test.tsx, which renders the page in
 * jsdom, and by scripts/verify-ebatt-574-open-source-runtime.ts, which reads it off a Workers
 * preview. The owner's copy: change it here and in src/app/open-source/ together.
 */
export const TITLE = "Open source";
export const DESCRIPTION =
  "eBatt's engineering core is open source under the GNU Affero General Public License. What the licence asks, what is left out, and how eBatt is built.";
export const CANONICAL = "https://ebatt.ai/open-source";
export const CAPTION = "Three ways to use eBatt, compared";

/** Every heading in page order. */
export const HEADINGS: readonly string[] = [
  "H1:Open source",
  "H2:Why we publish the calculations",
  "H2:What the licence asks of you",
  "H2:Compare three ways to use eBatt",
  "H2:What the public repository leaves out",
  "H2:How eBatt is built",
  "H2:Where the orchestrator came from",
  "H2:What the orchestrator shows you",
  "H3:Break a plan into ordered steps",
  "H3:Watch the agents work",
  "H3:Approve before anything goes live",
  "H3:Change the model for each agent",
  "H3:See what each agent consumes",
  "H2:Check whether it suits you",
  "H2:Ask for a copy",
  "H2:Read next",
];

/** Every <p> in page order, the lede first. */
export const PARAGRAPHS: readonly string[] = [
  "The engineering core of eBatt is open source under the GNU Affero General Public License (AGPL), version 3 or later. The code is at github.com/ebatt-ai/ebatt-core.",
  "eBatt sizes stationary batteries and works out the ventilation their rooms need. One calculator follows IEEE 485, the recommended practice of the Institute of Electrical and Electronics Engineers (IEEE) for sizing lead-acid batteries in stationary applications; the other follows EN 50272-2, the European Standard (EN) on safety requirements for stationary battery installations, which sets the airflow needed to dilute the hydrogen a battery gives off on charge.",
  "Engineers who perform and approve battery sizings and designs are largely responsible for them and mistakes at this critical early stage of a project can cost an engineer their job later on. Or, a reviewer / auditor may request detailed calculations, so we publish both calculators in full under src/lib/calculations/server/, where anyone can read the code beside the standard and run it without an account or a paid licence.",
  "eBatt Limited, a New Zealand company, holds the copyright and publishes the code. Under the AGPL you may run it, change it and pass it on under the same licence. Use inside your own firm creates no duty to publish: an engineering firm that modifies the sizing calculator for its own projects need not publish its changes.",
  "Section 13 covers the other case. If you change the code and let other people use your version over a network, you must offer those users the source of your version, which is the position of a manufacturer that puts a modified eBatt behind its dealer portal and of a distributor that runs a branded copy for its customers. The commercial licence lifts the obligation for an annual fee.",
  "For the middle column, start with the README in the repository.",
  "Our private repository holds some things that the public one does not. The enterprise edition directory, ee/, carries no open-source licence, and today it holds one feature, quote acceptance. Most of the battery catalogue and discharge-curve data belongs to the manufacturers who published it, so we license it separately, and the docs/ directory stays private. We also leave out the settings for our own servers and build pipeline, along with the tests that read any of those files; the README lists the tests. Without them the core still builds and the two calculators run with no keys; the artificial intelligence (AI) assistant, payments, email and the customer relationship management (CRM) link each need a key from your own account with the provider.",
  "A series of AI coding agents builds eBatt. Each is a program that uses an AI model to read and change code, and each has one job: plan a change, build it, review it, audit its security, test it, put it on the live site, or update the documentation. A program called IWO-DBOS, the orchestrator, runs the series: it starts from a specification, which is a written description of one change, decides which agent works next and checks what each one reports.",
  "The name stands for Ivan's Workflow Orchestrator (IWO) running on DBOS, an open-source library whose letters once stood for Database-Oriented Operating System. DBOS records every completed step in a PostgreSQL database, so an orchestrator that crashes or restarts resumes from the last finished step.",
  "The series starts at a specification. eBatt's owner usually starts earlier. The owner works a change out with Claude Code, the coding agent made by Anthropic, and together they write a Product Requirements Document (PRD), which says what to build and why. The owner then asks Claude Code to hand the PRD to the orchestrator, where the spec-author, an agent that writes specifications, takes it over. A PRD can carry a dependency graph, which lists the specifications and says which must finish before another may start, and with one the work begins at once. Without one the spec-author drafts the graph first, and that draft always waits for approval.",
  "The spec-author writes a specification only when the ones it depends on are finished, and divides it into as many as six sprints, each normally capped at five code files and 200 new lines of code. The finished specification waits for approval before the planner sees it, unless the hand-over allowed a specification to approve itself when its automatic checks pass and nothing in it is marked for the owner. So a change can stop for approval at three points: the graph, the specification and the deploy gate. Only the graph never approves itself.",
  "The owner always runs one more Claude Code session, outside the pipeline, to supervise it. That session follows a written procedure, a skill called shepherd-mode, whose test is whether the session could undo a decision itself: it may approve a routine gate, merge a change whose checks are green, restart a specification or settle a conflict between two changes. It must leave five things to the owner: destroying data that cannot be recovered, spending money, changing a credential or who has access, a ruling on engineering or the product, and anything the owner has forbidden. It may never weaken a test or switch off a check to get past a failure. That skill and the others that operate the orchestrator are private today, as the orchestrator is, and we plan to release them in its repository when that opens.",
  "Claude Code is the owner's choice, not a requirement. The supervisor needs three things: access to the orchestrator's web interface and to GitHub, the written procedure, and a model able to judge what it reads. The procedure is written in the open Agent Skills format, so another coding agent that runs shell commands and reads that format should be able to follow it, among them OpenCode, Pi, OpenAI's Codex and xAI's Grok Build, although only Claude Code has done the job here so far. Two agents of a different kind could share it. Claude Duet, Anthropic's agent that works through the day without being prompted, can start Claude Code sessions and send messages to them. A Hermes agent from Nous Research can run a skill on a timetable and report what it finds. A person can supervise without any agent at all: the orchestrator's dashboard shows every lane and every waiting gate, and its phone notifications can carry Approve and Reject buttons for each gate. Here a separate watcher already copies the orchestrator's alerts and raises one when the orchestrator goes quiet, but it decides nothing.",
  "Between 23 September and 12 December 2026 the orchestrator's ledger recorded 1,319 deployments of eBatt to production from 549 specifications, a figure that counts activity and says nothing about quality.",
  "The starting point was a thread that Boris Cherny, who created the coding agent Claude Code at Anthropic, posted on 2 January 2026. Cherny described running about five sessions side by side, agreeing a plan before any code is written, keeping a shared file of past mistakes, using helper agents to simplify and verify, and giving the agent a way to check its own work, which they called the most important tip. InfoQ's report of 10 January adds that each session had its own copy of the code. Neither source describes a series of roles.",
  "Vanya Smythe built the series, working with Claude Code. By 8 January 2026 Vanya had five agents running in separate terminal windows (a planner, a builder, a reviewer, a tester and a documentation agent), with a person passing the work from one to the next. Vanya called the arrangement the 'Boris Cherny Workflow', and it later became Ivan's Workflow. Cherny neither designed it nor endorses it.",
  "The rest came in stages, each built with Claude Code.",
  "The orchestrator's history holds 1,164 commits made on 138 different days between 17 February and 12 December 2026; Vanya estimates the work at hundreds of hours, and nobody logged them.",
  "IWO-DBOS has a dashboard, a web page from which one person runs the whole series, and the five pictures below show the one that runs eBatt, taken on 12 December 2026 and cropped.",
  "A programme is one plan broken into specifications; this one has eight, and the 'Deps' column lists the items each depends on. The orchestrator never runs two at once when one depends on the other. You see the whole job as a list, with what is finished and what each remaining part is waiting for.",
  "Each tab is one worker, and eBatt has eight: seven can each carry a specification, every attempt in its own copy of the code, and the eighth is for writing specifications. The panels hold raw output, the agents' own notes with lines cut in the middle, and all three agents were idle when we took the picture. The output is there so that you can read what each agent wrote as it worked.",
  "Specification EBATT-964, on its second attempt, has passed the planner, the builder, the reviewer, the security auditor and the tester, and now waits for approval. Nothing in it reaches the live site until it is approved, and the link at the end of each row opens that agent's report, so you can read what you are about to approve.",
  "Each of the eight agents has one menu for its AI model and one for effort, which sets how much the model reasons before it answers. On 12 December the reviewer ran on Claude Opus 5.5 and six of the others on DeepSeek V4.1 Flash through the OpenCode Go subscription. The orchestrator reads the settings each time it hands work to an agent, so a change takes effect at the next handoff without a restart.",
  "AI providers measure the text a model reads and writes in units called tokens, and they charge or set limits by the token. This table counts tokens by agent for the last 30 days: the agent that writes specifications averaged 7.35 million each time the orchestrator handed it work, and the deployer 487,100. We cropped the cost columns out.",
  "We wrote IWO-DBOS for our own use, and we think it will also suit people who are new to shipping software and want to run their own copy of eBatt. It checks the work in six ways:",
  "These checks catch some mistakes and miss others. The agents can be wrong, and a green check shows only that the tests somebody wrote have passed, so a person must still read what they approve. The engineer who signs a battery design stays responsible for it, whatever wrote the code that sized it.",
  "The IWO-DBOS repository is private today and available on request: ask us. We will release it as free and open-source software and make its repository public in due course. Ivan's Workflow, the earlier hand-driven version, is already public under the MIT licence, which takes its name from the Massachusetts Institute of Technology (MIT).",
  "There are two ways to run your own copy of eBatt: the open core, free under the AGPL, and the commercial licence, which covers a copy whose changes you keep private.",
];

/** Every <li>: the dated stages, the six checks, then the closing links. */
export const LIST_ITEMS: readonly string[] = [
  "19 January 2026. A sixth agent, the deployer, which puts finished work on the live site.",
  "17 February 2026. The first commit, or saved set of changes, of the orchestrator, which passes the work between agents so that a person no longer has to.",
  "23 April 2026. The orchestrator rebuilt on DBOS.",
  "12 June 2026. An agent that writes specifications, and programmes: one plan broken into specifications that depend on one another.",
  "4 July 2026. A security stage, which the orchestrator places between the reviewer and the tester.",
  "6 August 2026. OpenCode agents beside the Claude Code agents. The model list now offers Claude models, models on the OpenCode Go subscription and models on OpenCode Zen, OpenCode's pay-as-you-go service.",
  "23 and 24 September 2026. Parallel lanes: several specifications of one project in progress at once.",
  "The agent that writes the code does not approve it. A reviewer, a security auditor and a tester check it, and each is a separate agent.",
  "Rejected work goes back to the builder, and it must pass the stage that rejected it before it goes further.",
  "Nothing reaches the live site until it has passed the deploy gate.",
  "A change joins the main copy of the code only when the automatic checks on GitHub, where the code is kept, are green.",
  "After each release the orchestrator asks the host which version is live and compares the answer with the version it merged.",
  "An orchestrator that crashes resumes from the last finished step.",
  "Commercial licence",
  "Trust the numbers",
  "Pricing",
];

/** Every <figcaption>; the five screenshots have none. */
export const CAPTIONS: readonly string[] = [
  "Figure 1. From PRD to live. The top of the drawing is the way the owner usually works, and the dotted box is the supervising session, which stands outside the pipeline. Work that a stage rejects must pass that stage before it goes further. At the deploy gate, the last check before the live site, a change is approved automatically when it touches no protected file (the calculators, sign-in and payments are among those protected), weakens no test and has green checks. Anything else waits up to five days for approval, and so does every change that destroys stored data (a destructive database migration).",
  "Figure 2. One change in order of time, with a crash after step 14. The restarted orchestrator reads its record in PostgreSQL and hands the work to the reviewer; the builder does not run again.",
];

/** Every row, header row first, as TAG/scope:text. The corner cell is an empty <td>. */
export const TABLE: ReadonlyArray<readonly string[]> = [
  ["TD/:", "TH/col:Hosted at ebatt.ai", "TH/col:Self-host the open core", "TH/col:Commercial licence"],
  ["TH/row:Price", "TD/:Free tier, then a charge for each report", "TD/:Free", "TD/:US$33,000 per year for each instance"],
  ["TH/row:Your changes to the code", "TD/:Not applicable: you do not run the code", "TD/:Must be published if you serve other people", "TD/:Stay yours"],
  ["TH/row:Enterprise edition (ee/) features", "TD/:Included", "TD/:Not included", "TD/:Included"],
  ["TH/row:Permission to state “Powered by eBatt” on your own site", "TD/:No", "TD/:No", "TD/:Yes"],
  ["TH/row:Support", "TD/:Community", "TD/:Community", "TD/:Defined response times"],
  ["TH/row:Who it suits", "TD/:Engineers doing their own work", "TD/:Firms that run their own servers", "TD/:Manufacturers, distributors and original equipment manufacturers (OEMs)"],
];

/** Every <img>, as [src, alt]. */
export const IMAGES: ReadonlyArray<readonly [string, string]> = [
  ["/images/open-source/flow.svg", "How a change to eBatt goes from a requirements document to the live site, with the session that supervises it"],
  ["/images/open-source/sequence.svg", "One change in order of time, from the requirements document to the live site, including a crash and the restart after it"],
  ["/images/open-source/iwo-programme.webp", "A table for the programme 'features-page-2026-12'. Eight rows, F01 to F08, each with a specification number, a status, the items it depends on and a title. Seven rows read 'done'; F08 reads 'running'."],
  ["/images/open-source/iwo-lanes.webp", "Eight tabs named EBATT to EBATT-8, with EBATT-5 selected. Below them three panels headed Planner, Builder and Reviewer, each marked idle and filled with dense unformatted text from an agent: test counts, file names and timestamps."],
  ["/images/open-source/iwo-deploy-gate.webp", "Detail for specification EBATT-964, attempt 2 of 2, status pending. Three buttons: Approve pending gate, Resume, Cancel. A table lists five handoffs, from planner, builder, reviewer, security and tester, each marked success with a time."],
  ["/images/open-source/iwo-models.webp", "A settings table for the project ebatt. Eight agents, each with a menu for model and a menu for effort. Reviewer: Claude Opus 5.5. Deployer: Claude Sonnet 5.5. The other six: DeepSeek V4.1 Flash on OpenCode Go. A Save button."],
  ["/images/open-source/iwo-tokens.webp", "A table with one row for each of eight agents over 30 days: number of dispatches, sprint runs, average tokens for each dispatch, tokens read and written, and the share served from cache. The builder has 956 dispatches."],
];

/** The two drawings served below 720 px. */
export const NARROW_IMAGES: readonly string[] = [
  "/images/open-source/flow-mobile.svg",
  "/images/open-source/sequence-mobile.svg",
];

/** Every <a> in page order, as [href, text]. A picture links to its own file and has no text. */
export const LINKS: ReadonlyArray<readonly [string, string]> = [
  ["https://github.com/ebatt-ai/ebatt-core", "github.com/ebatt-ai/ebatt-core"],
  ["/commercial-licence", "commercial licence"],
  ["https://github.com/ebatt-ai/ebatt-core", "the repository"],
  ["/images/open-source/flow.svg", ""],
  ["/images/open-source/sequence.svg", ""],
  ["https://x.com/bcherny/status/2007179832300581177", "posted on 2 January 2026"],
  ["https://www.infoq.com/news/2026/01/claude-code-creator-workflow", "InfoQ's report of 10 January"],
  ["/images/open-source/iwo-programme.webp", ""],
  ["/images/open-source/iwo-lanes.webp", ""],
  ["/images/open-source/iwo-deploy-gate.webp", ""],
  ["/images/open-source/iwo-models.webp", ""],
  ["/images/open-source/iwo-tokens.webp", ""],
  ["/contact", "ask us"],
  ["https://github.com/No-Smoke/ivans-workflow", "public under the MIT licence"],
  ["/commercial-licence", "commercial licence"],
  ["/commercial-licence", "Commercial licence"],
  ["/trust", "Trust the numbers"],
  ["/pricing", "Pricing"],
];
