import type { CSSProperties } from "react";

/**
 * "Plugs into the tools your team already uses".
 * Server Component, ported from apps/website/index.html (V2) with the same class names
 * (landing-v2.css).
 */
export function IntegrationsSection() {
  return (
    <>
      <section className="panel int-panel" aria-labelledby="int-h">
        <div className="inner int-grid">
          <div className="int-copy" data-reveal>
            <h2 className="rv" id="int-h">Plugs into the tools your team already uses
            </h2>
            <p className="rv" style={{ "--i": "1" } as CSSProperties}>File bugs where your developers already work, test on the devices on your desk, and keep scripts in frameworks your team knows.
            </p>{" "}<a className="btn btn-light rv" style={{ "--i": "2" } as CSSProperties} href="#features">See what it does
              <svg aria-hidden="true"><use href="#i-arrow" />
              </svg></a>
          </div>
          <ul className="int-tiles" data-reveal>
            <li className="int-tile rv" style={{ "--i": "0", "--c": "#0052cc" } as CSSProperties}><span className="int-ic">
                <svg aria-hidden="true"><use href="#b-jira" />
                </svg></span><b>Jira</b>
              <small>Bug filing
              </small>
            </li>
            <li className="int-tile rv" style={{ "--i": "1", "--c": "#7b68ee" } as CSSProperties}><span className="int-ic">
                <svg aria-hidden="true"><use href="#b-clickup" />
                </svg></span><b>ClickUp</b>
              <small>Bug filing
              </small>
            </li>
            <li className="int-tile rv" style={{ "--i": "2", "--c": "#34a853" } as CSSProperties}><span className="int-ic">
                <svg aria-hidden="true"><use href="#b-android" />
                </svg></span><b>Android</b>
              <small>Phones &amp; emulators
              </small>
            </li>
            <li className="int-tile rv" style={{ "--i": "3", "--c": "#4285f4" } as CSSProperties}><span className="int-ic">
                <svg aria-hidden="true"><use href="#b-googlechrome" />
                </svg></span><b>Chromium</b>
              <small>Web testing
              </small>
            </li>
            <li className="int-tile rv" style={{ "--i": "4", "--c": "#ee376d" } as CSSProperties}><span className="int-ic">
                <svg aria-hidden="true"><use href="#b-appium" />
                </svg></span><b>Appium</b>
              <small>Mobile scripts
              </small>
            </li>
            <li className="int-tile rv" style={{ "--i": "5", "--c": "#ea5906" } as CSSProperties}><span className="int-ic">
                <svg aria-hidden="true"><use href="#b-webdriverio" />
                </svg></span><b>WebdriverIO</b>
              <small>Mobile scripts
              </small>
            </li>
            <li className="int-tile rv" style={{ "--i": "6", "--c": "#2ead33" } as CSSProperties}><span className="int-ic">
                <svg aria-hidden="true"><use href="#b-playwright" />
                </svg></span><b>Playwright</b>
              <small>Web scripts
              </small>
            </li>
            <li className="int-tile rv" style={{ "--i": "7", "--c": "#ec1c24" } as CSSProperties}><span className="int-ic">
                <svg aria-hidden="true"><use href="#b-adobeacrobatreader" />
                </svg></span><b>PDF</b>
              <small>Reports
              </small>
            </li>
          </ul>
        </div>
      </section>
    </>
  );
}
