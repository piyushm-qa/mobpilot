import type { CSSProperties } from "react";

/**
 * "Everything a QA team needs from requirement to release": the feature bento.
 * Server Component, ported from apps/website/index.html (V2) with the same class names
 * (landing-v2.css).
 */
export function FeaturesSection() {
  return (
    <>
      <section className="panel feat-panel" id="features">
        <div className="inner section">
          <div className="center" data-reveal>
            <h2 className="h2 rv" style={{ "--i": "1" } as CSSProperties}>Everything a QA team needs from requirement to release
            </h2>
          </div>
          <div className="bento" data-reveal>
            <article className="feat wide dark rv">
              <div>
                <h3>Test cases from your requirements
                </h3>
                <p>Module-wise cases with preconditions, steps and expected results, generated from the PRD before a build exists. Export them to CSV whenever you need.
                </p>
              </div>
              <div className="fvis" aria-hidden="true">
                <div className="tcase">
                  <div className="id">TC_CART_001{" "}<em>Ready</em>
                  </div>
                  <div className="lbl">Precondition
                  </div>
                  <div className="ln"><b>·</b>Signed in, one item in the cart
                  </div>
                  <div className="lbl">Steps
                  </div>
                  <div className="ln"><b>1</b>Open the cart
                  </div>
                  <div className="ln"><b>2</b>Remove the last item
                  </div>
                  <div className="ln"><b>3</b>Check the empty state
                  </div>
                  <div className="ln" style={{ "color": "#7ee2b0" } as CSSProperties}><b>✓</b>Shows &quot;Continue shopping&quot;
                  </div>
                </div>
              </div>
            </article>
            <article className="feat rv" style={{ "--i": "1" } as CSSProperties}>
              <div className="fvis" aria-hidden="true">
                <div className="mini-screen"><i style={{ "width": "70%" } as CSSProperties}></i><i></i><i style={{ "width": "55%" } as CSSProperties}></i><span className="btnx"></span><span className="btny"></span><span className="finger"></span>
                </div>
              </div>
              <div>
                <h3>An agent you can watch
                </h3>
                <p>Watch the device live while the agent inspects, taps, types, long-presses and handles permission prompts. Reply or redirect it at any point.
                </p>
              </div>
            </article>
            <article className="feat rv">
              <div className="code" aria-hidden="true"><span className="hl"></span>
                <div><span className="c">{"// cart_empty.spec · Appium"}</span>
                </div>
                <div><span className="k">it</span>(<span className="s">&apos;empty cart offers a way back&apos;</span>,
                </div>
                <div>{" "}<span className="k">async</span>{" "}() =&gt; &#123;
                </div>
                <div>{" "}<span className="k">await</span>{" "}cart.<span className="f">removeLast</span>();
                </div>
                <div>{" "}<span className="k">await</span>{" "}<span className="f">expect</span>(cart.empty)
                </div>
                <div>{" "}.<span className="f">toBeDisplayed</span>();
                </div>
                <div>&#125;);
                </div>
              </div>
              <div>
                <h3>Scripts you own
                </h3>
                <p>Stable cases become versioned scripts you can edit, export and rerun on every build. A broken locator gets a repair session, not a false bug.
                </p>
              </div>
              <div className="fw"><span>
                  <svg style={{ "color": "#ee376d" } as CSSProperties}><use href="#b-appium" />
                  </svg>Appium</span><span>
                  <svg style={{ "color": "#ea5906" } as CSSProperties}><use href="#b-webdriverio" />
                  </svg>WebdriverIO</span><span>
                  <svg style={{ "color": "#2ead33" } as CSSProperties}><use href="#b-playwright" />
                  </svg>Playwright</span>
              </div>
            </article>
            <article className="feat rv" style={{ "--i": "1" } as CSSProperties}>
              <div className="fvis" aria-hidden="true">
                <div className="fan">
                  <div className="ev v1"><b>Screenshot</b><i style={{ "width": "80%" } as CSSProperties}></i><i style={{ "width": "60%" } as CSSProperties}></i><i className="miss" style={{ "height": "20px", "border": "1.5px dashed #f08a8a", "background": "none" } as CSSProperties}></i>
                  </div>
                  <div className="ev v2"><b>Steps</b><i></i><i style={{ "width": "85%" } as CSSProperties}></i><i style={{ "width": "70%" } as CSSProperties}></i><i style={{ "width": "90%" } as CSSProperties}></i>
                  </div>
                  <div className="ev v3"><b>Video</b><span className="play"></span>
                  </div>
                </div>
              </div>
              <div>
                <h3>Bugs developers can act on
                </h3>
                <p>Steps, expected and actual behaviour, screenshots and video in one report. Every bug is saved automatically and exports as a PDF.
                </p>
              </div>
              <div className="trackers"><span>
                  <svg style={{ "color": "#0052cc" } as CSSProperties}><use href="#b-jira" />
                  </svg>Jira</span><span>
                  <svg style={{ "color": "#7b68ee" } as CSSProperties}><use href="#b-clickup" />
                  </svg>ClickUp</span><span>
                  <svg style={{ "color": "#ec1c24" } as CSSProperties}><use href="#b-adobeacrobatreader" />
                  </svg>PDF</span>
              </div>
            </article>
            <article className="feat rv" style={{ "--i": "2" } as CSSProperties}>
              <div className="fvis" aria-hidden="true">
                <div className="cov">
                  <div className="cov-top"><b><span data-count="16">16</span>{" "}/ 18</b><span>requirements covered</span>
                  </div>
                  <div className="meter"><i className="p"></i><i className="f"></i><i className="b"></i>
                  </div>
                  <div className="legend"><span><span className="dot"></span>13 passed</span><span><span className="dot" style={{ "background": "var(--bad-solid)" } as CSSProperties}></span>2 failed</span><span><span className="dot" style={{ "background": "var(--warn-solid)" } as CSSProperties}></span>1 blocked</span>
                  </div>
                </div>
              </div>
              <div>
                <h3>Know exactly what&apos;s covered
                </h3>
                <p>Every requirement links to its cases, runs and bugs. Pass and fail come from recorded runs, so the numbers in your report hold up.
                </p>
              </div>
            </article>
            <article className="feat rv">
              <div className="fvis" aria-hidden="true">
                <div className="scan">
                  <div className="shield">
                    <svg><use href="#i-shield" />
                    </svg>
                  </div>
                  <div className="checks"><span>
                      <svg><use href="#i-check" />
                      </svg>Sign-in and sessions</span><span>
                      <svg><use href="#i-check" />
                      </svg>Data exposure</span><span>
                      <svg><use href="#i-check" />
                      </svg>Input handling</span><span>
                      <svg><use href="#i-check" />
                      </svg>Secrets in the build</span>
                  </div>
                </div>
              </div>
              <div>
                <h3>A security check on every project
                </h3>
                <p>A security testing agent looks at authentication, data exposure, input handling and secrets, and reports only what it can show evidence for.
                </p>
              </div>
            </article>
            <article className="feat wide rv" style={{ "--i": "1" } as CSSProperties}>
              <div>
                <h3>See where users struggle
                </h3>
                <p>Give MobPilot a journey and a user, like first-time shoppers looking for delivery details. It walks the flow and returns prioritized recommendations with screens, effort and confidence.
                </p>
              </div>
              <div className="fvis" aria-hidden="true">
                <div className="journey">
                  <div className="path"><span className="st"><i></i>Home</span><span className="ln"></span><span className="st"><i></i>Search</span><span className="ln"></span><span className="st"><i></i>Product</span><span className="ln"></span><span className="st hot"><i></i>Delivery info</span>
                  </div>
                  <div className="reco"><b>Show the delivery cost before checkout</b><span style={{ "color": "var(--muted)", "fontSize": "13px" } as CSSProperties}>4 of 5 test journeys hunted for it on the product page.</span>
                    <div className="meta"><span>High priority</span><span>Small effort</span><span>High confidence</span>
                    </div>
                  </div>
                </div>
              </div>
            </article>
          </div>
        </div>
      </section>
    </>
  );
}
