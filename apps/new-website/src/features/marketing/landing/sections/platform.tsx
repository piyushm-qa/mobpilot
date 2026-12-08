import type { CSSProperties } from "react";

/**
 * "Runs on your machine. Shared through the cloud."
 * Server Component, ported from apps/website/index.html (V2) with the same class names
 * (landing-v2.css).
 */
export function PlatformSection() {
  return (
    <>
      <section className="section" id="platform" style={{ "paddingBottom": "0" } as CSSProperties}>
        <div className="inner center" data-reveal>
          <h2 className="h2 rv" style={{ "--i": "1" } as CSSProperties}>Runs on your machine. Shared through the cloud.
          </h2>
          <p className="lead rv" style={{ "--i": "2" } as CSSProperties}>Three parts, each with one job. Your builds and devices stay with you, and your results reach everyone who needs them.
          </p>
        </div>
        <div className="plat" data-reveal>
          <article className="zone rv">
            <div className="zone-h">
              <div>
                <h3>Desktop app
                </h3>
              </div><span className="zic">
                <svg aria-hidden="true"><use href="#i-monitor" />
                </svg></span>
            </div>
            <p>The AI agent, device and emulator management, test runs and evidence capture. Keeps testing offline where supported.
            </p>
            <div className="screen" aria-hidden="true">
              <div className="dev">
                <svg style={{ "color": "#34a853" } as CSSProperties}><use href="#b-android" />
                </svg>Pixel 8 · emulator<em><span className="dot live"></span>Connected</em>
              </div>
              <div className="dev">
                <svg style={{ "color": "#34a853" } as CSSProperties}><use href="#b-android" />
                </svg>Galaxy S23 · USB<em><span className="dot live"></span>Connected</em>
              </div>
              <div className="dev">
                <svg style={{ "color": "#4285f4" } as CSSProperties}><use href="#b-googlechrome" />
                </svg>Chromium<em><span className="dot live"></span>Ready</em>
              </div>
            </div>
          </article>
          <article className="zone cloud rv" style={{ "--i": "1" } as CSSProperties}>
            <div className="zone-h">
              <div>
                <h3>MobPilot Cloud
                </h3>
              </div><span className="zic">
                <svg aria-hidden="true"><use href="#i-cloud" />
                </svg></span>
            </div>
            <p>Accounts, organizations and permissions. Requirements, cases, scripts, runs, evidence and audit logs in one workspace per organization.
            </p>
            <div className="screen" aria-hidden="true">
              <div className="syncq">
                <div className="track">
                  <div>TC_CART_001 updated{" "}<b>synced</b>
                  </div>
                  <div>BUG-014 + 3 screenshots{" "}<b>synced</b>
                  </div>
                  <div>Run #212 results{" "}<b>synced</b>
                  </div>
                  <div>cart_empty.spec v4{" "}<b>synced</b>
                  </div>
                  <div>Release 2.3 report{" "}<b>synced</b>
                  </div>
                  <div>TC_CART_001 updated{" "}<b>synced</b>
                  </div>
                  <div>BUG-014 + 3 screenshots{" "}<b>synced</b>
                  </div>
                  <div>Run #212 results{" "}<b>synced</b>
                  </div>
                  <div>cart_empty.spec v4{" "}<b>synced</b>
                  </div>
                  <div>Release 2.3 report{" "}<b>synced</b>
                  </div>
                </div>
              </div>
            </div>
          </article>
          <article className="zone rv" style={{ "--i": "2" } as CSSProperties}>
            <div className="zone-h">
              <div>
                <h3>Web portal
                </h3>
              </div><span className="zic">
                <svg aria-hidden="true"><use href="#i-dash" />
                </svg></span>
            </div>
            <p>Dashboards, test cases, bug tracking and PDF reports for managers and clients. Team, billing and AI usage settings live here too.
            </p>
            <div className="screen" aria-hidden="true">
              <div className="bars">
                <div><i className="f" style={{ "height": "14%" } as CSSProperties}></i><i className="p" style={{ "height": "62%" } as CSSProperties}></i><span>Cart</span>
                </div>
                <div><i className="f" style={{ "height": "22%" } as CSSProperties}></i><i className="p" style={{ "height": "48%" } as CSSProperties}></i><span>Checkout</span>
                </div>
                <div><i className="f" style={{ "height": "6%" } as CSSProperties}></i><i className="p" style={{ "height": "80%" } as CSSProperties}></i><span>Orders</span>
                </div>
                <div><i className="p" style={{ "height": "70%" } as CSSProperties}></i><span>Auth</span>
                </div>
              </div>
              <div className="share">Release 2.3 report{" "}<em>Shared with client</em>
              </div>
            </div>
          </article>
        </div>
      </section>
    </>
  );
}
