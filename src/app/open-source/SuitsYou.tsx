import Link from "next/link";
import type { ReactElement } from "react";
import { MarketingSection } from "@/components/marketing/MarketingPage";
import { MarketingProse } from "@/components/marketing/MarketingProse";

const CHECKS = [
  "The agent that writes the code does not approve it. A reviewer, a security auditor and a tester check it, and each is a separate agent.",
  "Rejected work goes back to the builder, and it must pass the stage that rejected it before it goes further.",
  "Nothing reaches the live site until it has passed the deploy gate.",
  "A change joins the main copy of the code only when the automatic checks on GitHub, where the code is kept, are green.",
  "After each release the orchestrator asks the host which version is live and compares the answer with the version it merged.",
  "An orchestrator that crashes resumes from the last finished step.",
] as const;

/** Whom the orchestrator suits and how to get it (/open-source, issue #3381). */
export function SuitsYou(): ReactElement {
  return (
    <>
      <MarketingSection id="suits-you" heading="Check whether it suits you">
        <MarketingProse>
          <p>
            We wrote IWO-DBOS for our own use, and we think it will also suit people who are new to shipping software
            and want to run their own copy of eBatt. It checks the work in six ways:
          </p>
          <ul>
            {CHECKS.map((check) => (
              <li key={check}>{check}</li>
            ))}
          </ul>
          <p>
            These checks catch some mistakes and miss others. The agents can be wrong, and a green check shows only
            that the tests somebody wrote have passed, so a person must still read what they approve. The engineer who
            signs a battery design stays responsible for it, whatever wrote the code that sized it.
          </p>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="ask" heading="Ask for a copy">
        <MarketingProse>
          <p>
            The IWO-DBOS repository is private today and available on request: <Link href="/contact">ask us</Link>. We
            will release it as free and open-source software and make its repository public in due course. Ivan&apos;s
            Workflow, the earlier hand-driven version, is already{" "}
            <a href="https://github.com/No-Smoke/ivans-workflow">public under the MIT licence</a>, which takes its
            name from the Massachusetts Institute of Technology (MIT).
          </p>
          <p>
            There are two ways to run your own copy of eBatt: the open core, free under the AGPL, and the{" "}
            <Link href="/commercial-licence">commercial licence</Link>, which covers a copy whose changes you keep private.
          </p>
        </MarketingProse>
      </MarketingSection>
    </>
  );
}
