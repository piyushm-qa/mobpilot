import type { CSSProperties } from "react";

/**
 * "From a PRD to a signed-off release in four steps".
 * Server Component, ported from apps/website/index.html (V2) with the same class names
 * (landing-v2.css).
 */
export function HowSection() {
  return (
    <>
      <section className="panel" id="how">
        <div className="inner how">
          <div className="how-copy" data-reveal>
            <h2 className="h2 rv" style={{ "--i": "1" } as CSSProperties}>From a PRD to a signed-off release in four steps
            </h2>
            <p className="lead rv" style={{ "--i": "2" } as CSSProperties}>Start with the document you already have. MobPilot turns it into a coverage plan, asks your QA Lead to approve it, then tests on the devices on your desk.
            </p>
            <p className="lead rv" style={{ "--i": "3" } as CSSProperties}>Have only a spec and no build yet? Generate the test cases first and run them when the build lands. When the spec changes, MobPilot updates the cases and asks before removing any.
            </p>
          </div>
          <ol className="steps" data-reveal style={{ "margin": "0", "padding": "0", "listStyle": "none" } as CSSProperties}>
            <li className="step rv">
              <div className="vis" aria-hidden="true">
                <div className="feed-mask">
                  <div className="feed">
                    <div><b>REQ-CART-01</b>Add item to cart
                    </div>
                    <div><b>REQ-CART-04</b>Empty cart offers a way back
                    </div>
                    <div><b>REQ-CHK-02</b>Coupon applies to total
                    </div>
                    <div><b>REQ-CHK-05</b>Saved card can be removed
                    </div>
                    <div><b>REQ-ORD-03</b>Order history pages
                    </div>
                    <div><b>REQ-AUTH-02</b>OTP is six digits
                    </div>
                    <div><b>REQ-PUSH-01</b>Ask permission once
                    </div>
                  </div>
                </div>
              </div>
              <div>
                <h3><span className="num">1</span>Upload the requirements
                </h3>
                <p>Drop in the SOW or PRD. MobPilot extracts each requirement and asks about the gaps, like what should happen after the last item is removed.
                </p>
              </div>
            </li>
            <li className="step rv" style={{ "--i": "1" } as CSSProperties}>
              <div className="vis" aria-hidden="true">
                <svg className="and"><use href="#b-android" />
                </svg>
                <div className="phone"><span className="tap"></span>
                </div><span className="cable"></span>
              </div>
              <div>
                <h3><span className="num">2</span>Connect a device
                </h3>
                <p>Plug in an Android phone, start an emulator or open a website in Chromium. The setup check tells you what&apos;s missing.
                </p>
              </div>
            </li>
            <li className="step rv" style={{ "--i": "2" } as CSSProperties}>
              <div className="vis" aria-hidden="true">
                <div className="plan">
                  <small>Coverage plan
                  </small><span>
                    <svg><use href="#i-check" />
                    </svg>Cart</span><span>
                    <svg><use href="#i-check" />
                    </svg>Checkout</span><span>
                    <svg><use href="#i-check" />
                    </svg>Orders</span>
                </div>
              </div>
              <div>
                <h3><span className="num">3</span>Approve the plan
                </h3>
                <p>Your QA Lead signs off module-wise coverage. Then the agent explores, records cases and turns the stable ones into scripts.
                </p>
              </div>
            </li>
            <li className="step rv" style={{ "--i": "3" } as CSSProperties}>
              <div className="vis" aria-hidden="true">
                <div className="send"><span className="doc">
                    <svg><use href="#b-adobeacrobatreader" />
                    </svg>Release 2.3.pdf</span><em>Shared with client</em>
                </div>
              </div>
              <div>
                <h3><span className="num">4</span>Share the evidence
                </h3>
                <p>Cases, runs and bugs sync to the cloud. Send a PDF report to your client or file reviewed bugs to Jira or ClickUp.
                </p>
              </div>
            </li>
          </ol>
        </div>
      </section>
    </>
  );
}
