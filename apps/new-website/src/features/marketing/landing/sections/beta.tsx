import type { CSSProperties } from "react";
import Link from "next/link";

/**
 * "Test MobPilot on a real project with us".
 * Server Component, ported from apps/website/index.html (V2) with the same class names
 * (landing-v2.css).
 */
export function BetaSection() {
  return (
    <>
      <section className="panel beta-panel" id="beta" aria-labelledby="beta-h">
        <div className="inner beta-grid">
          <div className="beta-copy" data-reveal>
            <h2 className="rv" style={{ "--i": "1" } as CSSProperties} id="beta-h">Test MobPilot on a real project with us
            </h2>
            <p className="rv" style={{ "--i": "2" } as CSSProperties}>We&apos;re onboarding a small group of QA teams before public launch. Bring a live project, and your feedback shapes the product and the plans.
            </p>
            <div className="beta-actions rv" style={{ "--i": "3" } as CSSProperties}>{" "}<Link className="btn btn-light" href="/signup">Request beta access
                <svg aria-hidden="true"><use href="#i-arrow" />
                </svg></Link>{" "}<a className="btn btn-ghost-dark" href="#top" data-focus-signup data-note="Leave your email and mention a demo; we'll set up a 30-minute walkthrough.">Book a demo</a>
            </div>
          </div>
          <ol className="beta-steps" data-reveal>
            <li className="rv"><span>1</span>Tell us about your team and the product you test.
            </li>
            <li className="rv" style={{ "--i": "1" } as CSSProperties}><span>2</span>We set up your organization and walk your team through the first project.
            </li>
            <li className="rv" style={{ "--i": "2" } as CSSProperties}><span>3</span>You test on your own devices with direct access to our team.
            </li>
          </ol>
        </div>
      </section>
    </>
  );
}
