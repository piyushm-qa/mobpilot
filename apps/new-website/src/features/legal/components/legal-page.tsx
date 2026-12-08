import Link from "next/link";
import { IconBack } from "@/components/icons";
import { Brand } from "@/components/layout/brand";
import type { LegalDoc } from "../content";
import { RichText } from "./rich-text";
import s from "./legal.module.css";

/**
 * A legal document (terms of service, privacy policy): one white panel edge to edge, a back link and
 * the logo, the heading, an "On this page" list that follows the reader on wide screens, and the
 * numbered sections. Server-only: no client code.
 */
export function LegalPage({ doc, other }: { doc: LegalDoc; other: { href: string; label: string } }) {
  return (
    <div className={s.page}>
      <main className={s.shell}>
        <section className={s.panel}>
          <div className={s.doc}>
            <div className={s.top}>
              <Link href="/" className={s.back}>
                <IconBack />
                <span className={s["back-label"]}>Back to home</span>
              </Link>
              <Brand gradientId="mp-logo-legal" />
            </div>
            <header className={s.head}>
              <h1>{doc.title}</h1>
              <p className={s.meta}>Last updated {doc.updated}</p>
              <p className={s.intro}>{doc.intro}</p>
            </header>
            <div className={s.body}>
              <nav className={s.toc} aria-label="On this page">
                <p className={s["toc-title"]}>On this page</p>
                <ol>
                  {doc.sections.map((section) => (
                    <li key={section.id}>
                      <a href={`#${section.id}`}>{section.title}</a>
                    </li>
                  ))}
                </ol>
              </nav>
              <div>
                {doc.sections.map((section, index) => (
                  <section key={section.id} id={section.id} aria-labelledby={`${section.id}-h`} className={s.section}>
                    <h2 id={`${section.id}-h`}>
                      {index + 1}. {section.title}
                    </h2>
                    {section.blocks.map((block, i) =>
                      typeof block === "string" ? (
                        <p key={i}>
                          <RichText text={block} />
                        </p>
                      ) : (
                        <ul key={i}>
                          {block.list.map((item, j) => (
                            <li key={j}>
                              <RichText text={item} />
                            </li>
                          ))}
                        </ul>
                      )
                    )}
                  </section>
                ))}
                <p className={s.links}>
                  <Link href={other.href}>{other.label}</Link>
                  <Link href="/signup">Start your free trial</Link>
                  <Link href="/signin">Sign in</Link>
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
