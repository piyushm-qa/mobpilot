import Link from "next/link";

/**
 * Scroll progress bar and the header: logo, section links, Sign in and the trial button. It turns into a floating pill once scrolled (client/scroll-ui.tsx).
 * Server Component, ported from apps/website/index.html (V2) with the same class names
 * (landing-v2.css).
 */
export function SiteHeader() {
  return (
    <>
      <div className="progress" id="progress" aria-hidden="true">
      </div>
      <header className="site-head" id="site-head">
        <nav className="nav" aria-label="Main">{" "}<a className="brand" href="#top" aria-label="MobPilot">
            <svg className="logo" aria-hidden="true"><use href="#logo" />
            </svg>
            <svg className="wordmark brand-name" aria-hidden="true" viewBox="0 0 137 44"><use href="#wordmark" />
            </svg></a>
          <ul className="nav-links">
            <li><a href="#how">How it works</a>
            </li>
            <li><a href="#platform">Platform</a>
            </li>
            <li><a href="#features">Features</a>
            </li>
            <li><a href="#pricing">Pricing</a>
            </li>
            <li><a href="#faq">FAQ</a>
            </li>
            <li className="keep"><Link href="/signin">Sign in</Link>
            </li>
            <li className="keep"><Link className="btn btn-accent" href="/signup">Start free trial
                <svg aria-hidden="true"><use href="#i-arrow" />
                </svg></Link>
            </li>
          </ul>
        </nav>
      </header>
    </>
  );
}
