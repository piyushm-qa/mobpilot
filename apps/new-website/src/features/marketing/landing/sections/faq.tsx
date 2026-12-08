import type { CSSProperties } from "react";

/**
 * "Before you ask": one answer open at a time (client/faq.tsx).
 * Server Component, ported from apps/website/index.html (V2) with the same class names
 * (landing-v2.css).
 */
export function FaqSection() {
  return (
    <>
      <section className="panel faq-panel" id="faq">
        <div className="inner faq-wrap">
          <div className="faq-copy" data-reveal>{" "}<span className="faq-mark rv" aria-hidden="true">?</span>
            <h2 className="rv" style={{ "--i": "1" } as CSSProperties}>Before you{" "}<em>ask</em>
            </h2>{" "}<span className="faq-rule rv" style={{ "--i": "2" } as CSSProperties} aria-hidden="true"></span>
            <p className="lead rv" style={{ "--i": "2" } as CSSProperties}>What QA leads want to know before they move a live project onto MobPilot.
            </p>
            <div className="faq-art rv" style={{ "--i": "3" } as CSSProperties} aria-hidden="true">{" "}<span className="art-blob"></span>{" "}<span className="art-shadow"></span>{" "}<span className="bub bub-q">?</span>{" "}<span className="bub bub-dots"><i></i><i></i><i></i></span>{" "}<span className="sparks"><i></i><i></i><i></i></span>
            </div>
          </div>
          <div className="faq-side">
            <div className="faq" id="faq-list">
              <div className="qa">
                <button className="q" id="q1" aria-expanded="true" aria-controls="a1"><span className="qi" aria-hidden="true">
                    <svg><use href="#i-cloud" />
                    </svg></span><span className="qt">Do my tests run in the cloud?</span><span className="tg" aria-hidden="true">
                    <svg><use href="#i-down" />
                    </svg></span>
                </button>
                <div className="a" id="a1" role="region" aria-labelledby="q1">
                  <div>
                    <p>No. Tests run in the desktop app on your own machine, against the phones, emulators and browsers you connect. The cloud stores your results and handles accounts, sharing and reports.
                    </p>
                  </div>
                </div>
              </div>
              <div className="qa">
                <button className="q" id="q2" aria-expanded="false" aria-controls="a2"><span className="qi" aria-hidden="true">
                    <svg><use href="#i-phone" />
                    </svg></span><span className="qt">What can MobPilot test?</span><span className="tg" aria-hidden="true">
                    <svg><use href="#i-down" />
                    </svg></span>
                </button>
                <div className="a" id="a2" role="region" aria-labelledby="q2">
                  <div>
                    <p>Android apps and websites. An Android project can also include related web URLs, such as an admin panel, so one project covers the whole product.
                    </p>
                  </div>
                </div>
              </div>
              <div className="qa">
                <button className="q" id="q3" aria-expanded="false" aria-controls="a3"><span className="qi" aria-hidden="true">
                    <svg><use href="#i-rocket" />
                    </svg></span><span className="qt">Do I need a build to get started?</span><span className="tg" aria-hidden="true">
                    <svg><use href="#i-down" />
                    </svg></span>
                </button>
                <div className="a" id="a3" role="region" aria-labelledby="q3">
                  <div>
                    <p>No. With only a specification you can generate test cases for planning and review. Execution results come later, once a device or test site is available.
                    </p>
                  </div>
                </div>
              </div>
              <div className="qa">
                <button className="q" id="q4" aria-expanded="false" aria-controls="a4"><span className="qi" aria-hidden="true">
                    <svg><use href="#i-users" />
                    </svg></span><span className="qt">Do managers and clients need to install anything?</span><span className="tg" aria-hidden="true">
                    <svg><use href="#i-down" />
                    </svg></span>
                </button>
                <div className="a" id="a4" role="region" aria-labelledby="q4">
                  <div>
                    <p>No. Managers and clients use the web portal in any browser, and see only the projects and reports you share with them. Only the people running tests install the desktop app.
                    </p>
                  </div>
                </div>
              </div>
              <div className="qa">
                <button className="q" id="q5" aria-expanded="false" aria-controls="a5"><span className="qi" aria-hidden="true">
                    <svg><use href="#i-bug" />
                    </svg></span><span className="qt">Which bug trackers does MobPilot support?</span><span className="tg" aria-hidden="true">
                    <svg><use href="#i-down" />
                    </svg></span>
                </button>
                <div className="a" id="a5" role="region" aria-labelledby="q5">
                  <div>
                    <p>Jira and ClickUp. Reviewed bugs are filed with their steps, expected and actual behaviour and screenshots. You can also export any bug as a PDF.
                    </p>
                  </div>
                </div>
              </div>
              <div className="qa">
                <button className="q" id="q6" aria-expanded="false" aria-controls="a6"><span className="qi" aria-hidden="true">
                    <svg><use href="#i-layers" />
                    </svg></span><span className="qt">Can I bring my existing desktop projects?</span><span className="tg" aria-hidden="true">
                    <svg><use href="#i-down" />
                    </svg></span>
                </button>
                <div className="a" id="a6" role="region" aria-labelledby="q6">
                  <div>
                    <p>Yes. Local projects can be migrated to your organization&apos;s cloud workspace, including test cases, scripts, run history and bugs.
                    </p>
                  </div>
                </div>
              </div>
              <div className="qa">
                <button className="q" id="q7" aria-expanded="false" aria-controls="a7"><span className="qi" aria-hidden="true">
                    <svg><use href="#i-link" />
                    </svg></span><span className="qt">What happens when I lose my connection?</span><span className="tg" aria-hidden="true">
                    <svg><use href="#i-down" />
                    </svg></span>
                </button>
                <div className="a" id="a7" role="region" aria-labelledby="q7">
                  <div>
                    <p>You keep testing where offline mode is supported. Changes wait in a queue and sync when you&apos;re back online, with conflict handling so nothing is lost or duplicated.
                    </p>
                  </div>
                </div>
              </div>
              <div className="qa">
                <button className="q" id="q8" aria-expanded="false" aria-controls="a8"><span className="qi" aria-hidden="true">
                    <svg><use href="#i-bars" />
                    </svg></span><span className="qt">How is AI usage counted?</span><span className="tg" aria-hidden="true">
                    <svg><use href="#i-down" />
                    </svg></span>
                </button>
                <div className="a" id="a8" role="region" aria-labelledby="q8">
                  <div>
                    <p>AI usage is tracked per organization and each plan has a limit. Admins see consumption in the web portal and can add usage packs when the team needs more.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
