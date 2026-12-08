import type { CSSProperties } from "react";
import Link from "next/link";

/**
 * "Start free. Grow with your QA team."
 * Server Component, ported from apps/website/index.html (V2) with the same class names
 * (landing-v2.css).
 */
export function PricingSection() {
  return (
    <>
      <section className="section" id="pricing" style={{ "paddingBottom": "40px" } as CSSProperties}>
        <div className="inner center" data-reveal>
          <h2 className="h2 rv" style={{ "--i": "1" } as CSSProperties}>Start free. Grow with your QA team.
          </h2>
          <p className="lead rv" style={{ "--i": "2" } as CSSProperties}>Every plan includes the desktop app, the web portal and cloud sync. Plans differ in seats, projects and AI usage. Pay monthly or annually.
          </p>
        </div>
        <div className="plans" data-reveal>
          <article className="plan-card rv">
            <div className="plan-head">Free trial
            </div>
            <div className="price">14 days
              <small>No card details needed
              </small>
            </div>
            <dl className="lim">
              <div>
                <dt>Users
                </dt>
                <dd>Up to 3
                </dd>
              </div>
              <div>
                <dt>Projects
                </dt>
                <dd>1
                </dd>
              </div>
              <div>
                <dt>AI usage
                </dt>
                <dd>Limited
                </dd>
              </div>
            </dl>
            <ul className="inc">
              <li>
                <svg><use href="#i-check" />
                </svg>Desktop app and web portal
              </li>
              <li>
                <svg><use href="#i-check" />
                </svg>Bug reports and PDF exports
              </li>
              <li>
                <svg><use href="#i-check" />
                </svg>Move to any plan later
              </li>
            </ul>{" "}<Link className="btn plan-cta" href="/signup">Start free trial</Link>
          </article>
          <article className="plan-card rv" style={{ "--i": "1" } as CSSProperties}>
            <div className="plan-head">Team
            </div>
            <div className="price">Coming soon
              <small>For small QA teams
              </small>
            </div>
            <dl className="lim">
              <div>
                <dt>Users
                </dt>
                <dd>Up to 10
                </dd>
              </div>
              <div>
                <dt>Projects
                </dt>
                <dd>10
                </dd>
              </div>
              <div>
                <dt>AI usage
                </dt>
                <dd>Standard
                </dd>
              </div>
            </dl>
            <ul className="inc">
              <li>
                <svg><use href="#i-check" />
                </svg>Jira and ClickUp integrations
              </li>
              <li>
                <svg><use href="#i-check" />
                </svg>Secure client report sharing
              </li>
            </ul>{" "}<Link className="btn plan-cta" href="/signup">Join the beta</Link>
          </article>
          <article className="plan-card dark rv" style={{ "--i": "2" } as CSSProperties}>
            <div className="plan-head">Business{" "}<span className="ptag">For growing teams</span>
            </div>
            <div className="price">Coming soon
              <small>For QA across many products
              </small>
            </div>
            <dl className="lim">
              <div>
                <dt>Users
                </dt>
                <dd>Up to 50
                </dd>
              </div>
              <div>
                <dt>Projects
                </dt>
                <dd>Unlimited*
                </dd>
              </div>
              <div>
                <dt>AI usage
                </dt>
                <dd>Higher limits
                </dd>
              </div>
            </dl>
            <ul className="inc">
              <li>
                <svg><use href="#i-check" />
                </svg>Everything in Team
              </li>
              <li>
                <svg><use href="#i-check" />
                </svg>Priority support
              </li>
            </ul>{" "}<Link className="btn plan-cta" href="/signup">Join the beta</Link>
          </article>
          <article className="plan-card rv" style={{ "--i": "3" } as CSSProperties}>
            <div className="plan-head">Enterprise
            </div>
            <div className="price">Custom
              <small>Tailored to your organization
              </small>
            </div>
            <dl className="lim">
              <div>
                <dt>Users
                </dt>
                <dd>Custom
                </dd>
              </div>
              <div>
                <dt>Projects
                </dt>
                <dd>Custom
                </dd>
              </div>
              <div>
                <dt>AI usage
                </dt>
                <dd>Custom
                </dd>
              </div>
            </dl>
            <ul className="inc">
              <li>
                <svg><use href="#i-check" />
                </svg>Single Sign-On and advanced audit reports
              </li>
              <li>
                <svg><use href="#i-check" />
                </svg>Option to use your own AI account
              </li>
              <li>
                <svg><use href="#i-check" />
                </svg>Dedicated support
              </li>
            </ul>{" "}<a className="btn plan-cta" href="#beta">Talk to us</a>
          </article>
        </div>
        <div className="addons" data-reveal><b className="rv">Add when you need them</b><span className="rv" style={{ "--i": "1" } as CSSProperties}>AI usage packs</span><span className="rv" style={{ "--i": "2" } as CSSProperties}>Extra seats</span><span className="rv" style={{ "--i": "3" } as CSSProperties}>Extra storage</span><span className="rv" style={{ "--i": "4" } as CSSProperties}>Premium support</span><span className="rv" style={{ "--i": "5" } as CSSProperties}>Enterprise customization</span>
        </div>
        <p className="footnote inner">*Subject to fair usage. Plan limits are indicative during the private beta. Prices are announced at public launch.
        </p>
      </section>
    </>
  );
}
