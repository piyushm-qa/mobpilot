import type { CSSProperties } from "react";

/**
 * "Your test data stays yours".
 * Server Component, ported from apps/website/index.html (V2) with the same class names
 * (landing-v2.css).
 */
export function SecuritySection() {
  return (
    <>
      <section className="panel" id="security">
        <div className="inner section">
          <div className="sec-head" data-reveal>
            <div style={{ "display": "grid", "gap": "18px" } as CSSProperties}>
              <h2 className="h2 rv" style={{ "--i": "1" } as CSSProperties}>Your test data stays yours
              </h2>
            </div>
            <p className="lead rv" style={{ "--i": "2" } as CSSProperties}>QA data often includes unreleased features and client information. MobPilot keeps each organization separate and under its own control.
            </p>
          </div>
          <div className="sec-grid" data-reveal>
            <div className="sec rv">
              <h3><span className="si">
                  <svg><use href="#i-wall" />
                  </svg></span>Isolated per organization
              </h3>
              <p>Each organization&apos;s projects, evidence and reports are kept apart from every other customer&apos;s.
              </p>
            </div>
            <div className="sec rv" style={{ "--i": "1" } as CSSProperties}>
              <h3><span className="si">
                  <svg><use href="#i-lock" />
                  </svg></span>Encrypted
              </h3>
              <p>Data is encrypted in transit and at rest across the desktop app, the cloud and the web portal.
              </p>
            </div>
            <div className="sec rv" style={{ "--i": "2" } as CSSProperties}>
              <h3><span className="si">
                  <svg><use href="#i-log" />
                  </svg></span>Audit logs
              </h3>
              <p>See who changed a case, approved a release or shared a report, and when.
              </p>
            </div>
            <div className="sec rv">
              <h3><span className="si">
                  <svg><use href="#i-hand" />
                  </svg></span>Approvals for risky actions
              </h3>
              <p>The agent asks a person before destructive steps, like clearing app data or deleting records.
              </p>
            </div>
            <div className="sec rv" style={{ "--i": "1" } as CSSProperties}>
              <h3><span className="si">
                  <svg><use href="#i-export" />
                  </svg></span>Export and deletion
              </h3>
              <p>Export your data whenever you need it, or delete it when a project or contract ends.
              </p>
            </div>
            <div className="sec rv" style={{ "--i": "2" } as CSSProperties}>
              <h3><span className="si">
                  <svg><use href="#i-offline" />
                  </svg></span>Safe offline sync
              </h3>
              <p>Work without a connection. Changes queue, retry and resolve conflicts, so nothing is lost or duplicated.
              </p>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
