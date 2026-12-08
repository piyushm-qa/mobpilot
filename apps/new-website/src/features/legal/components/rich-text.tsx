import { Fragment } from "react";
import s from "./legal.module.css";

/**
 * Renders the legal text's inline marks without HTML strings: [placeholder] as a highlighted mark
 * (still to fill in), **bold** and `code`. Everything else is plain text, escaped by React.
 */
const MARKS = /(\[[^\]]+\]|\*\*[^*]+\*\*|`[^`]+`)/g;

export function RichText({ text }: { text: string }) {
  return (
    <>
      {text.split(MARKS).map((part, i) => {
        if (part.startsWith("[") && part.endsWith("]")) {
          return (
            <mark key={i} className={s.fill}>
              {part}
            </mark>
          );
        }
        if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
        if (part.startsWith("`") && part.endsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}
