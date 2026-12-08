import Link from "next/link";

/**
 * Footer: brand, link columns, copyright, legal links and back to top.
 * Server Component, ported from apps/website/index.html (V2) with the same class names
 * (landing-v2.css).
 */
export function SiteFooter() {
  return (
    <>
      <footer className="panel foot">
        <div className="foot-top">
          <div className="foot-brand"><a className="brand" href="#top" aria-label="MobPilot">
              <svg className="logo" aria-hidden="true"><use href="#logo" />
              </svg>
              <svg className="wordmark" aria-hidden="true" viewBox="0 0 137 44"><use href="#wordmark" />
              </svg></a>
            <p>The AI QA agent that tests Android apps and websites on your own devices and shares the proof with your whole team.
            </p>
          </div>
          <div>
            <h4>Product
            </h4>
            <ul>
              <li><a href="#how">How it works</a>
              </li>
              <li><a href="#platform">Platform</a>
              </li>
              <li><a href="#features">Features</a>
              </li>
              <li><a href="#pricing">Pricing</a>
              </li>
            </ul>
          </div>
          <div>
            <h4>For teams
            </h4>
            <ul>
              <li><a href="#roles">Roles &amp; access</a>
              </li>
              <li><a href="#security">Security &amp; data</a>
              </li>
              <li><a href="#faq">FAQ</a>
              </li>
            </ul>
          </div>
          <div>
            <h4>Get started
            </h4>
            <ul>
              <li><Link href="/signup">Start free trial</Link>
              </li>
              <li><Link href="/signin">Sign in</Link>
              </li>
              <li><a href="#beta">Book a demo</a>
              </li>
            </ul>
          </div>
        </div>
        <div className="foot-bot"><span>© 2026 MobPilot. All rights reserved.{" "}<Link href="/terms">Terms of service</Link>{" · "}<Link href="/privacy">Privacy policy</Link></span><a className="totop" href="#top">Back to top
            <svg aria-hidden="true"><use href="#i-arrow" />
            </svg></a>
        </div>
      </footer>
    </>
  );
}
