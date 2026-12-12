import type { ReactElement } from "react";
import { MarketingFigure } from "@/components/marketing/MarketingFigure";
import { MarketingSection } from "@/components/marketing/MarketingPage";
import { MarketingProse } from "@/components/marketing/MarketingProse";

/**
 * The dashboard that runs eBatt, pictured on 12 December 2026 and cropped. The crops leave out the
 * cost columns and anything that names a customer; a retaken picture must leave them out too.
 */
const SCREENS = [
  {
    heading: "Break a plan into ordered steps",
    body: "A programme is one plan broken into specifications; this one has eight, and the 'Deps' column lists the items each depends on. The orchestrator never runs two at once when one depends on the other. You see the whole job as a list, with what is finished and what each remaining part is waiting for.",
    src: "/images/open-source/iwo-programme.webp",
    width: 1814, height: 714,
    alt: "A table for the programme 'features-page-2026-12'. Eight rows, F01 to F08, each with a specification number, a status, the items it depends on and a title. Seven rows read 'done'; F08 reads 'running'.",
  },
  {
    heading: "Watch the agents work",
    body: "Each tab is one worker, and eBatt has eight: seven can each carry a specification, every attempt in its own copy of the code, and the eighth is for writing specifications. The panels hold raw output, the agents' own notes with lines cut in the middle, and all three agents were idle when we took the picture. The output is there so that you can read what each agent wrote as it worked.",
    src: "/images/open-source/iwo-lanes.webp",
    width: 1800, height: 646,
    alt: "Eight tabs named EBATT to EBATT-8, with EBATT-5 selected. Below them three panels headed Planner, Builder and Reviewer, each marked idle and filled with dense unformatted text from an agent: test counts, file names and timestamps.",
  },
  {
    heading: "Approve before anything goes live",
    body: "Specification EBATT-964, on its second attempt, has passed the planner, the builder, the reviewer, the security auditor and the tester, and now waits for approval. Nothing in it reaches the live site until it is approved, and the link at the end of each row opens that agent's report, so you can read what you are about to approve.",
    src: "/images/open-source/iwo-deploy-gate.webp",
    width: 1300, height: 990,
    alt: "Detail for specification EBATT-964, attempt 2 of 2, status pending. Three buttons: Approve pending gate, Resume, Cancel. A table lists five handoffs, from planner, builder, reviewer, security and tester, each marked success with a time.",
  },
  {
    heading: "Change the model for each agent",
    body: "Each of the eight agents has one menu for its AI model and one for effort, which sets how much the model reasons before it answers. On 12 December the reviewer ran on Claude Opus 5.5 and six of the others on DeepSeek V4.1 Flash through the OpenCode Go subscription. The orchestrator reads the settings each time it hands work to an agent, so a change takes effect at the next handoff without a restart.",
    src: "/images/open-source/iwo-models.webp",
    width: 1800, height: 807,
    alt: "A settings table for the project ebatt. Eight agents, each with a menu for model and a menu for effort. Reviewer: Claude Opus 5.5. Deployer: Claude Sonnet 5.5. The other six: DeepSeek V4.1 Flash on OpenCode Go. A Save button.",
  },
  {
    heading: "See what each agent consumes",
    body: "AI providers measure the text a model reads and writes in units called tokens, and they charge or set limits by the token. This table counts tokens by agent for the last 30 days: the agent that writes specifications averaged 7.35 million each time the orchestrator handed it work, and the deployer 487,100. We cropped the cost columns out.",
    src: "/images/open-source/iwo-tokens.webp",
    width: 1720, height: 750,
    alt: "A table with one row for each of eight agents over 30 days: number of dispatches, sprint runs, average tokens for each dispatch, tokens read and written, and the share served from cache. The builder has 956 dispatches.",
  },
] as const;

/** Five screens of the orchestrator's dashboard, one paragraph each (/open-source, issue #3381). */
export function OrchestratorDashboard(): ReactElement {
  return (
    <MarketingSection id="dashboard" heading="What the orchestrator shows you">
      <MarketingProse>
        <p>
          IWO-DBOS has a dashboard, a web page from which one person runs the whole series, and the five pictures
          below show the one that runs eBatt, taken on 12 December 2026 and cropped.
        </p>
      </MarketingProse>
      {SCREENS.map(({ heading, body, ...image }) => (
        <div key={heading}>
          <MarketingProse>
            <h3>{heading}</h3>
            <p>{body}</p>
          </MarketingProse>
          <MarketingFigure {...image} />
        </div>
      ))}
    </MarketingSection>
  );
}
