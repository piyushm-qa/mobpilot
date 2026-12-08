import type { CSSProperties } from "react";

/**
 * Hero panel: headline, email form, facts, the animated app mock, and "QA lives all over the place" with the tool chips that fall into the funnel (client/funnel.tsx).
 * Server Component, ported from apps/website/index.html (V2) with the same class names
 * (landing-v2.css).
 */
export function HeroSection() {
  return (
    <>
      <section className="panel hero-panel hero" id="funnel-panel">
        <div className="inner hero-copy">
          <h1><span className="line">Every requirement tested</span><span className="line"><span className="mark"><span className="mark-fill" aria-hidden="true"></span><span className="mark-text">with proof</span></span>attached</span>
          </h1>
          <p className="hero-sub">MobPilot is an AI QA agent for your whole team. It reads your PRD, tests your app on your own phones, emulators and browsers, and hands back test cases, repeatable scripts and bugs with screenshots and video.
          </p>
          <form className="email" data-signup noValidate>
            <label htmlFor="email-hero" className="sr">Work email
            </label>{" "}<input id="email-hero" type="email" placeholder="Enter your work email" autoComplete="email" />
            <button className="btn btn-accent" type="submit">Start free trial
            </button>
          </form>
          <p className="form-note" aria-live="polite">
          </p>
          <div className="facts">{" "}<span>
              <svg className="draw" aria-hidden="true"><use href="#i-check" />
              </svg>14-day free trial</span>{" "}<span>
              <svg className="draw" aria-hidden="true"><use href="#i-check" />
              </svg>Tests run on your machine</span>{" "}<span>
              <svg className="draw" aria-hidden="true"><use href="#i-check" />
              </svg>Files bugs to Jira &amp; ClickUp</span>
          </div>
        </div>
        <div className="mock-wrap">
          <div className="stage" aria-hidden="true"><i style={{ "--h": "440px", "--d": "6" } as CSSProperties}></i><i style={{ "--h": "390px", "--d": "5" } as CSSProperties}></i><i style={{ "--h": "330px", "--d": "4" } as CSSProperties}></i><i style={{ "--h": "280px", "--d": "3" } as CSSProperties}></i><i style={{ "--h": "235px", "--d": "2" } as CSSProperties}></i><i style={{ "--h": "195px", "--d": "1" } as CSSProperties}></i><i style={{ "--h": "160px", "--d": "0" } as CSSProperties}></i><i style={{ "--h": "160px", "--d": "0" } as CSSProperties}></i><i style={{ "--h": "195px", "--d": "1" } as CSSProperties}></i><i style={{ "--h": "235px", "--d": "2" } as CSSProperties}></i><i style={{ "--h": "280px", "--d": "3" } as CSSProperties}></i><i style={{ "--h": "330px", "--d": "4" } as CSSProperties}></i><i style={{ "--h": "390px", "--d": "5" } as CSSProperties}></i><i style={{ "--h": "440px", "--d": "6" } as CSSProperties}></i>
          </div>
          <div className="mock-scale" id="mock-scale">
            <div className="mock" id="mock" role="img" aria-label="Example MobPilot web portal: the agent is asked to test the empty-cart flow on a Pixel 8 and files bugs with screenshots.">
              <div className="mk-top">
                <div className="mk-top-l">
                  <svg className="logo" style={{ "width": "28px", "height": "28px" } as CSSProperties} aria-hidden="true"><use href="#logo" />
                  </svg><span className="mk-switch">ShopEasy · Release 2.3
                    <svg style={{ "width": "14px", "height": "14px", "color": "var(--muted)" } as CSSProperties}><use href="#i-down" />
                    </svg></span>
                </div>
                <div className="mk-sync"><span className="dot live"></span>Synced from 3 desktops{" "}<span className="mk-avatar">PM</span>
                </div>
              </div>
              <div className="mk-body">
                <div className="mk-side">
                  <div className="mk-item"><i></i>Overview
                  </div>
                  <div className="mk-item on"><i></i>Bugs<b data-bugcount>14</b>
                  </div>
                  <div className="mk-item"><i></i>Test cases<b>128</b>
                  </div>
                  <div className="mk-item"><i></i>Runs<b>36</b>
                  </div>
                  <div className="mk-item"><i></i>Reports<b>5</b>
                  </div>
                  <div className="mk-label">PROJECTS
                  </div>
                  <div className="mk-item"><i></i>ShopEasy Android<b>24</b>
                  </div>
                  <div className="mk-item"><i></i>ShopEasy Admin<b>9</b>
                  </div>
                  <div className="mk-label">PLATFORM
                  </div>
                  <div className="mk-item"><span className="dot"></span>Android<b>41</b>
                  </div>
                  <div className="mk-item"><span className="dot" style={{ "background": "var(--accent)" } as CSSProperties}></span>Web<b>22</b>
                  </div>
                </div>
                <div className="mk-main" data-mock-palette>
                  <div className="mk-ask">
                    <svg aria-hidden="true"><use href="#i-search" />
                    </svg><span><span data-typed>Test the empty-cart flow on Pixel 8</span><span className="caret fade" data-caret></span></span>
                  </div>
                  <p className="mk-status fade" data-status>Run #212 finished: 41 passed, 3 failed, 2 blocked. Three new bugs filed with evidence.
                  </p>
                  <div className="mk-title"><b>Latest bugs</b><span>Filed by the agent, reviewed by your QA Lead</span>
                  </div>
                  <div className="mk-cards">
                    <article className="bug">
                      <div className="bug-top"><span>
                          <svg style={{ "color": "#34a853" } as CSSProperties}><use href="#b-android" />
                          </svg>Android</span><span>Today</span>
                      </div>
                      <div className="bug-t">Continue shopping button missing
                      </div>
                      <div className="bug-n">REQ-CART-04 · empty cart needs a way back
                      </div>
                      <div className="shot" style={{ "background": "#17132b", "color": "#fff" } as CSSProperties}><i style={{ "width": "60%" } as CSSProperties}></i><i style={{ "width": "80%" } as CSSProperties}></i><i className="miss"></i><span className="sev" style={{ "color": "var(--bad)" } as CSSProperties}>High</span>
                      </div>
                    </article>
                    <article className="bug">
                      <div className="bug-top"><span>
                          <svg style={{ "color": "#4285f4" } as CSSProperties}><use href="#b-googlechrome" />
                          </svg>Web</span><span>Mon</span>
                      </div>
                      <div className="bug-t">Checkout total ignores the coupon
                      </div>
                      <div className="bug-n">Admin panel shows the right total
                      </div>
                      <div className="shot" style={{ "background": "#efeef5", "color": "#17132e" } as CSSProperties}><i style={{ "width": "70%" } as CSSProperties}></i><i style={{ "width": "45%" } as CSSProperties}></i><i style={{ "width": "85%" } as CSSProperties}></i><span className="sev" style={{ "color": "var(--bad)" } as CSSProperties}>High</span>
                      </div>
                    </article>
                    <article className="bug">
                      <div className="bug-top"><span>
                          <svg style={{ "color": "#34a853" } as CSSProperties}><use href="#b-android" />
                          </svg>Android</span><span>Tue</span>
                      </div>
                      <div className="bug-t">OTP field accepts seven digits
                      </div>
                      <div className="bug-n">Found while testing sign-up
                      </div>
                      <div className="shot" style={{ "background": "#6a00f4", "color": "#fff" } as CSSProperties}><i style={{ "width": "50%" } as CSSProperties}></i><i style={{ "width": "75%" } as CSSProperties}></i><span className="sev" style={{ "color": "var(--warn)" } as CSSProperties}>Medium</span>
                      </div>
                    </article>
                    <article className="bug">
                      <div className="bug-top"><span>
                          <svg style={{ "color": "#4285f4" } as CSSProperties}><use href="#b-googlechrome" />
                          </svg>Web</span><span>Wed</span>
                      </div>
                      <div className="bug-t">Order history repeats page two
                      </div>
                      <div className="bug-n">Reproduced in Chromium and on a Pixel
                      </div>
                      <div className="shot" style={{ "background": "#d1e9ff", "color": "#17132e" } as CSSProperties}><i style={{ "width": "65%" } as CSSProperties}></i><i style={{ "width": "90%" } as CSSProperties}></i><i style={{ "width": "40%" } as CSSProperties}></i><span className="sev" style={{ "color": "var(--muted)" } as CSSProperties}>Low</span>
                      </div>
                    </article>
                    <article className="bug">
                      <div className="bug-top"><span>
                          <svg style={{ "color": "#34a853" } as CSSProperties}><use href="#b-android" />
                          </svg>Android</span><span>Thu</span>
                      </div>
                      <div className="bug-t">Push permission asked twice
                      </div>
                      <div className="bug-n">Seen after a fresh install
                      </div>
                      <div className="shot" style={{ "background": "#17132b", "color": "#fff" } as CSSProperties}><i style={{ "width": "55%" } as CSSProperties}></i><span className="sev" style={{ "color": "var(--warn)" } as CSSProperties}>Medium</span>
                      </div>
                    </article>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className="why inner center" data-reveal>
          <h2 className="h2 rv" style={{ "--i": "1" } as CSSProperties}>QA lives all over the place
          </h2>
          <p className="lead rv" style={{ "--i": "2" } as CSSProperties}>The requirements are a PDF, the cases a spreadsheet, the bugs in Jira and the screenshots somewhere in Slack. Every release, someone stitches it back together by hand.
          </p>
        </div>
        <div className="tags-zone" id="tags-zone">
          <div className="tags" id="tags">{" "}<span className="tag" style={{ "--r": "-6deg", "--c": "#ec1c24" } as CSSProperties}><span className="ic">
                <svg><use href="#b-adobeacrobatreader" />
                </svg></span>requirements_v7_FINAL.pdf</span>{" "}<span className="tag" style={{ "--r": "4deg", "--y": "14px", "--c": "#217346" } as CSSProperties}><span className="ic">
                <svg><use href="#b-microsoftexcel" />
                </svg></span>test-cases (2).xlsx</span>{" "}<span className="tag" style={{ "--r": "-3deg", "--c": "#0052cc" } as CSSProperties}><span className="ic">
                <svg><use href="#b-jira" />
                </svg></span>Jira · 214 open issues</span>{" "}<span className="tag" style={{ "--r": "5deg", "--y": "10px", "--c": "#4a154b" } as CSSProperties}><span className="ic">
                <svg><use href="#b-slack" />
                </svg></span>&quot;can you repro this?&quot;</span>{" "}<span className="tag extra" style={{ "--r": "-5deg", "--c": "#f08c00" } as CSSProperties}><span className="ic">
                <svg><use href="#i-image" />
                </svg></span>screenshot_0412.png</span>{" "}<span className="tag" style={{ "--r": "3deg", "--y": "-6px", "--c": "#7b68ee" } as CSSProperties}><span className="ic">
                <svg><use href="#b-clickup" />
                </svg></span>ClickUp sprint board</span>{" "}<span className="tag" style={{ "--r": "-4deg", "--y": "8px", "--c": "#34a853" } as CSSProperties}><span className="ic">
                <svg><use href="#b-android" />
                </svg></span>emulator-5554 offline</span>{" "}<span className="tag extra" style={{ "--r": "6deg", "--c": "#2b579a" } as CSSProperties}><span className="ic">
                <svg><use href="#b-microsoftword" />
                </svg></span>regression-checklist.docx</span>{" "}<span className="tag extra" style={{ "--r": "-2deg", "--y": "12px", "--c": "#25d366" } as CSSProperties}><span className="ic">
                <svg><use href="#b-whatsapp" />
                </svg></span>build link in WhatsApp</span>{" "}<span className="tag extra" style={{ "--r": "4deg", "--c": "#4285f4" } as CSSProperties}><span className="ic">
                <svg><use href="#b-googlechrome" />
                </svg></span>&quot;only fails on Chrome&quot;</span>
          </div>
        </div>
      </section>
    </>
  );
}
