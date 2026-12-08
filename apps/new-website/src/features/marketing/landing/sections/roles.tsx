import type { CSSProperties } from "react";

/**
 * "The right view for everyone on the project": role tabs (client/role-tabs.tsx).
 * Server Component, ported from apps/website/index.html (V2) with the same class names
 * (landing-v2.css).
 */
export function RolesSection() {
  return (
    <>
      <section className="panel" id="roles">
        <div className="inner roles">
          <div className="roles-copy" data-reveal>
            <h2 className="h2 rv" style={{ "--i": "1" } as CSSProperties}>The right view for everyone on the project
            </h2>
            <p className="lead rv" style={{ "--i": "2" } as CSSProperties}>Invite your team, give each person a role and choose which projects they can open. Clients see only what you share with them.
            </p>
          </div>
          <div className="roles-side">
            <div className="tabs" role="tablist" aria-label="Roles" id="role-tabs">{" "}<span className="tab-ind" aria-hidden="true"></span>
              <button className="tab" role="tab" id="t-owner" aria-controls="p-owner" aria-selected="false" tabIndex={-1}>Owner
              </button>
              <button className="tab" role="tab" id="t-admin" aria-controls="p-admin" aria-selected="false" tabIndex={-1}>Admin
              </button>
              <button className="tab" role="tab" id="t-lead" aria-controls="p-lead" aria-selected="true">QA Lead
              </button>
              <button className="tab" role="tab" id="t-tester" aria-controls="p-tester" aria-selected="false" tabIndex={-1}>QA Tester
              </button>
              <button className="tab" role="tab" id="t-client" aria-controls="p-client" aria-selected="false" tabIndex={-1}>Client
              </button>
            </div>
            <div className="role-card">
              <div className="role-pane" role="tabpanel" id="p-owner" aria-labelledby="t-owner" hidden>
                <div className="rh">
                  <h3>Owner
                  </h3><span className="where">
                    <svg><use href="#i-dash" />
                    </svg>Web portal</span>
                </div>
                <p>Has complete control of the organization.
                </p>
                <ul className="can">
                  <li>
                    <svg><use href="#i-card" />
                    </svg>Manages the subscription, billing and invoices
                  </li>
                  <li>
                    <svg><use href="#i-users" />
                    </svg>Everything an Admin can do
                  </li>
                  <li>
                    <svg><use href="#i-chart" />
                    </svg>Sees AI usage across the organization
                  </li>
                </ul>
              </div>
              <div className="role-pane" role="tabpanel" id="p-admin" aria-labelledby="t-admin" hidden>
                <div className="rh">
                  <h3>Admin
                  </h3><span className="where">
                    <svg><use href="#i-dash" />
                    </svg>Web portal</span>
                </div>
                <p>Runs the team and the projects.
                </p>
                <ul className="can">
                  <li>
                    <svg><use href="#i-users" />
                    </svg>Invites team members and manages seats
                  </li>
                  <li>
                    <svg><use href="#i-lock" />
                    </svg>Sets roles and project-level permissions
                  </li>
                  <li>
                    <svg><use href="#i-flag" />
                    </svg>Creates and archives projects
                  </li>
                </ul>
              </div>
              <div className="role-pane" role="tabpanel" id="p-lead" aria-labelledby="t-lead">
                <div className="rh">
                  <h3>QA Lead
                  </h3><span className="where">
                    <svg><use href="#i-monitor" />
                    </svg>Desktop + web portal</span>
                </div>
                <p>Owns test planning and the quality call on each release.
                </p>
                <ul className="can">
                  <li>
                    <svg><use href="#i-doc" />
                    </svg>Approves coverage plans and test cases
                  </li>
                  <li>
                    <svg><use href="#i-play" />
                    </svg>Runs and reviews executions
                  </li>
                  <li>
                    <svg><use href="#i-check" />
                    </svg>Signs off releases with a quality report
                  </li>
                </ul>
              </div>
              <div className="role-pane" role="tabpanel" id="p-tester" aria-labelledby="t-tester" hidden>
                <div className="rh">
                  <h3>QA Tester
                  </h3><span className="where">
                    <svg><use href="#i-monitor" />
                    </svg>Desktop + web portal</span>
                </div>
                <p>Does the hands-on testing with the agent.
                </p>
                <ul className="can">
                  <li>
                    <svg><use href="#i-phone" />
                    </svg>Tests on connected devices and browsers
                  </li>
                  <li>
                    <svg><use href="#i-doc" />
                    </svg>Manages test cases and scripts
                  </li>
                  <li>
                    <svg><use href="#i-bug" />
                    </svg>Reports bugs and generates reports
                  </li>
                </ul>
              </div>
              <div className="role-pane" role="tabpanel" id="p-client" aria-labelledby="t-client" hidden>
                <div className="rh">
                  <h3>Viewer / Client
                  </h3><span className="where">
                    <svg><use href="#i-dash" />
                    </svg>Web portal, no install</span>
                </div>
                <p>Follows progress without touching the testing.
                </p>
                <ul className="can">
                  <li>
                    <svg><use href="#i-chart" />
                    </svg>Sees the dashboards you authorize
                  </li>
                  <li>
                    <svg><use href="#i-eye" />
                    </svg>Tracks testing progress per release
                  </li>
                  <li>
                    <svg><use href="#b-adobeacrobatreader" />
                    </svg>Opens shared PDF reports
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
