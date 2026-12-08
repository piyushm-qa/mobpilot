import type { CSSProperties } from "react";

/**
 * "Now it all lives in one place": the ask-box demo (client/typing-demos.tsx).
 * Server Component, ported from apps/website/index.html (V2) with the same class names
 * (landing-v2.css).
 */
export function OnePlaceSection() {
  return (
    <>
      <section className="section inner split-sec" data-reveal>
        <div className="split-copy">
          <h2 className="h2 rv" style={{ "--i": "1" } as CSSProperties}>Now it all lives in one place
          </h2>
          <p className="lead rv" style={{ "--i": "2" } as CSSProperties}>Requirements, test cases, runs, bugs and evidence stay linked to each other. Ask in plain words and MobPilot answers from what your team actually tested, not from what someone remembers.
          </p>
          <ul className="split-points rv" style={{ "--i": "3" } as CSSProperties}>
            <li>
              <svg aria-hidden="true"><use href="#i-check" />
              </svg>Search across every project you can open
            </li>
            <li>
              <svg aria-hidden="true"><use href="#i-check" />
              </svg>Results come from recorded runs, not guesses
            </li>
            <li>
              <svg aria-hidden="true"><use href="#i-check" />
              </svg>One click to the screenshots and the bug
            </li>
          </ul>
        </div>
        <div className="ask-box rv" style={{ "--i": "2" } as CSSProperties} data-ask>
          <div className="ask-q">
            <svg aria-hidden="true"><use href="#i-search" />
            </svg><span><span data-typed>Which checkout requirements failed on Android this week?</span><span className="caret fade" data-caret></span></span>
          </div>
          <div className="ask-chips fade" data-chips><span className="fchip">module:{" "}<b>checkout</b></span><span className="fchip">platform:{" "}<b>android</b></span><span className="fchip">runs:{" "}<b>this week</b></span>
          </div>
          <div className="ask-rows" data-rows>
            <div className="row"><span className="req">REQ-CHK-02</span>
              <div>
                <div className="t">Coupon applies to order total
                </div>
                <div className="s">TC_CHK_014 · Run #212
                </div>
              </div><span className="x">BUG-015</span><span className="status fail"><span className="dot"></span>Failed</span>
            </div>
            <div className="row"><span className="req">REQ-CHK-05</span>
              <div>
                <div className="t">Saved card can be removed
                </div>
                <div className="s">TC_CHK_022 · Run #212
                </div>
              </div><span className="x">BUG-017</span><span className="status fail"><span className="dot"></span>Failed</span>
            </div>
            <div className="row"><span className="req">REQ-CHK-07</span>
              <div>
                <div className="t">Address form validates postcode
                </div>
                <div className="s">TC_CHK_031 · Run #209
                </div>
              </div><span className="x">Needs test data</span><span className="status block"><span className="dot"></span>Blocked</span>
            </div>
            <div className="row"><span className="req">REQ-CHK-01</span>
              <div>
                <div className="t">Guest checkout completes
                </div>
                <div className="s">TC_CHK_003 · Run #212
                </div>
              </div><span className="x">6 screens attached</span><span className="status pass"><span className="dot"></span>Passed</span>
            </div>
          </div>
          <p className="ask-foot">Every result links back to the run, the screenshots and the requirement it proves.
          </p>
        </div>
      </section>
    </>
  );
}
