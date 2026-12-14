import type { ReactElement } from "react";
import { MarketingFigure } from "@/components/marketing/MarketingFigure";
import { MarketingSection } from "@/components/marketing/MarketingPage";
import { MarketingProse } from "@/components/marketing/MarketingProse";

/** What was added to the pipeline, and when: the dates come from the project's own records and commits. */
const STAGES = [
  ["19 January 2026", "A sixth agent, the deployer, which puts finished work on the live site."],
  ["17 February 2026", "The first commit, or saved set of changes, of the orchestrator, which passes the work between agents so that a person no longer has to."],
  ["23 April 2026", "The orchestrator rebuilt on DBOS."],
  ["12 June 2026", "An agent that writes specifications, and programmes: one plan broken into specifications that depend on one another."],
  ["4 July 2026", "A security stage, which the orchestrator places between the reviewer and the tester."],
  ["6 August 2026", "OpenCode agents beside the Claude Code agents. The model list now offers Claude models, models on the OpenCode Go subscription and models on OpenCode Zen, OpenCode's pay-as-you-go service."],
  ["23 and 24 September 2026", "Parallel lanes: several specifications of one project in progress at once."],
] as const;

/** How eBatt is built, and where the orchestrator came from (/open-source, issue #3381). */
export function BuildPipeline(): ReactElement {
  return (
    <>
      <MarketingSection id="how-built" heading="How eBatt is built">
        <MarketingProse>
          <p>
            A series of AI coding agents builds eBatt. Each is a program that uses an AI model to read and change
            code, and each has one job: plan a change, build it, review it, audit its security, test it, put it on the
            live site, or update the documentation. A program called IWO-DBOS, the orchestrator, runs the series: it
            starts from a specification, which is a written description of one change, decides which agent works next
            and checks what each one reports.
          </p>
          <p>
            The name stands for Ivan&apos;s Workflow Orchestrator (IWO) running on DBOS, an open-source library whose
            letters once stood for Database-Oriented Operating System. DBOS records every completed step in a
            PostgreSQL database, so an orchestrator that crashes or restarts resumes from the last finished step.
          </p>
          <p>
            The series starts at a specification. eBatt&apos;s owner usually starts earlier. The owner works a change
            out with Claude Code, the coding agent made by Anthropic, and together they write a Product Requirements
            Document (PRD), which says what to build and why. The owner then asks Claude Code to hand the PRD to the
            orchestrator, where the spec-author, an agent that writes specifications, takes it over. A PRD can carry a
            dependency graph, which lists the specifications and says which must finish before another may start, and
            with one the work begins at once. Without one the spec-author drafts the graph first, and that draft
            always waits for approval.
          </p>
          <p>
            The spec-author writes a specification only when the ones it depends on are finished, and divides it into
            as many as six sprints, each normally capped at five code files and 200 new lines of code. The finished
            specification waits for approval before the planner sees it, unless the hand-over allowed a specification
            to approve itself when its automatic checks pass and nothing in it is marked for the owner. So a change can
            stop for approval at three points: the graph, the specification and the deploy gate. Only the graph never
            approves itself.
          </p>
          <p>
            The owner always runs one more Claude Code session, outside the pipeline, to supervise it. That session
            follows a written procedure, a skill called shepherd-mode, whose test is whether the session could undo a
            decision itself: it may approve a routine gate, merge a change whose checks are green, restart a
            specification or settle a conflict between two changes. It must leave five things to the owner: destroying
            data that cannot be recovered, spending money, changing a credential or who has access, a ruling on
            engineering or the product, and anything the owner has forbidden. It may never weaken a test or switch off
            a check to get past a failure. That skill and the others that operate the orchestrator are private today,
            as the orchestrator is, and we plan to release them in its repository when that opens.
          </p>
          <p>
            Claude Code is the owner&apos;s choice, not a requirement. The supervisor needs three things:
            access to the orchestrator&apos;s web interface and to GitHub, the written procedure, and a model
            able to judge what it reads. The procedure is written in the open Agent Skills format, so another
            coding agent that runs shell commands and reads that format should be able to follow it, among
            them OpenCode, Pi, OpenAI&apos;s Codex and xAI&apos;s Grok Build, although only Claude Code has
            done the job here so far. Two agents of a different kind could share it. Claude Duet,
            Anthropic&apos;s agent that works through the day without being prompted, can start Claude Code
            sessions and send messages to them. A Hermes agent from Nous Research can run a skill on a
            timetable and report what it finds. A person can supervise without any agent at all: the
            orchestrator&apos;s dashboard shows every lane and every waiting gate, and its phone notifications
            can carry Approve and Reject buttons for each gate. Here a separate watcher already copies the
            orchestrator&apos;s alerts and raises one when the orchestrator goes quiet, but it decides
            nothing.
          </p>
        </MarketingProse>
        <MarketingFigure
          src="/images/open-source/flow.svg"
          width={880} height={860}
          alt="How a change to eBatt goes from a requirements document to the live site, with the session that supervises it"
          caption={
            <>
              <strong>Figure 1. From PRD to live.</strong> The top of the drawing is the way the owner usually works,
              and the dotted box is the supervising session, which stands outside the pipeline. Work that a stage
              rejects must pass that stage before it goes further. At the deploy gate, the last check before the live site, a change is approved
              automatically when it touches no protected file (the calculators, sign-in and payments are among those
              protected), weakens no test and has green checks. Anything else waits up to five days for approval, and so
              does every change that destroys stored data (a destructive database migration).
            </>
          }
          narrow={{ src: "/images/open-source/flow-mobile.svg", width: 340, height: 1814 }}
        />
        <MarketingFigure
          src="/images/open-source/sequence.svg"
          width={880} height={1329}
          alt="One change in order of time, from the requirements document to the live site, including a crash and the restart after it"
          caption={
            <>
              <strong>Figure 2. One change in order of time, with a crash after step 14.</strong> The restarted orchestrator
              reads its record in PostgreSQL and hands the work to the reviewer; the builder does not run again.
            </>
          }
          narrow={{ src: "/images/open-source/sequence-mobile.svg", width: 340, height: 1632 }}
        />
        <MarketingProse>
          <p>
            Between 23 September and 12 December 2026 the orchestrator&apos;s ledger recorded 1,319 deployments of
            eBatt to production from 549 specifications, a figure that counts activity and says nothing about quality.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="origin" heading="Where the orchestrator came from">
        <MarketingProse>
          <p>
            The starting point was a thread that Boris Cherny, who created the coding agent Claude Code at Anthropic,{" "}
            <a href="https://x.com/bcherny/status/2007179832300581177">posted on 2 January 2026</a>. Cherny described
            running about five sessions side by side, agreeing a plan before any code is written, keeping a shared
            file of past mistakes, using helper agents to simplify and verify, and giving the agent a way to check its
            own work, which they called the most important tip.{" "}
            <a href="https://www.infoq.com/news/2026/01/claude-code-creator-workflow">InfoQ&apos;s report of 10
            January</a> adds that each session had its own copy of the code. Neither source describes a series of
            roles.
          </p>
          <p>
            Vanya Smythe built the series, working with Claude Code. By 8 January 2026 Vanya had five agents running
            in separate terminal windows (a planner, a builder, a reviewer, a tester and a documentation agent), with
            a person passing the work from one to the next. Vanya called the arrangement the &apos;Boris Cherny
            Workflow&apos;, and it later became Ivan&apos;s Workflow. Cherny neither designed it nor endorses it.
          </p>
          <p>The rest came in stages, each built with Claude Code.</p>
          <ul>
            {STAGES.map(([date, added]) => (
              <li key={date}>
                <strong>{date}.</strong> {added}
              </li>
            ))}
          </ul>
          <p>
            The orchestrator&apos;s history holds 1,164 commits made on 138 different days between 17 February and 12
            December 2026; Vanya estimates the work at hundreds of hours, and nobody logged them.
          </p>
        </MarketingProse>
      </MarketingSection>
    </>
  );
}
