// A reading drawn with formatting that can never be pressed (omnigent-ae, 2026-12-02): tables,
// bold, italic, strikethrough, lists, quotes, headings at body size, inline code and code blocks.
// It calls Streamdown directly, not through MessageResponse, which forces its own `pre` (the
// Run, wrap and copy buttons) and `table` over any caller's overrides. Protection is the allowed
// element list: Streamdown filters disallowed elements BEFORE component overrides run, so a
// link, image, input or button is unwrapped to its text and no override for them exists here.
// It sets no plugin (no mermaid, math or highlighting), no raw HTML plugin and no controls.
// `skipHtml` would do nothing without the raw plugin (Streamdown then draws HTML as literal
// text), so the server's refusal of markup and the list below are what hold. A throw falls back
// to the plain text drawing inside this component, so no caller needs its own boundary.

import { Component, type ComponentProps, type ReactNode } from "react";
import { defaultRehypePlugins, Streamdown, type StreamdownProps } from "streamdown";
import { aeSafeReading } from "@/lib/aeSafeReading";

const ALLOWED = [
  "p",
  "br",
  "strong",
  "em",
  "del",
  "ul",
  "ol",
  "li",
  "blockquote",
  "hr",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "code",
  "pre",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
];

// Sanitize and harden stay (no image prefix is allowed); the raw HTML plugin is dropped.
const harden = defaultRehypePlugins.harden as readonly [unknown, Record<string, unknown>];
const REHYPE = [
  defaultRehypePlugins.sanitize,
  [harden[0], { ...harden[1], allowedImagePrefixes: [] }],
] as unknown as NonNullable<StreamdownProps["rehypePlugins"]>;

const heading = ({ children }: ComponentProps<"p">) => <p className="font-semibold">{children}</p>;
// Plain list elements: Streamdown's own `li` carries `[&>p]:inline`, which would draw the
// paragraphs and headings of one item side by side as one line (the server's wording checks
// read them as separate blocks), and its `ul` and `ol` are `list-inside`, so a wrapped item
// continues under its bullet. Overridden: ul, ol, li. Checked and left alone: blockquote, td
// and th carry no class that turns a child block inline.
// Plain elements only: Streamdown's own `pre` adds `data-block`, which brings back the copy and
// download buttons. Both `pre` and `code` are overridden so neither path can reach them.
const COMPONENTS = {
  h1: heading,
  h2: heading,
  h3: heading,
  h4: heading,
  h5: heading,
  h6: heading,
  ul: ({ children }: ComponentProps<"ul">) => (
    <ul className="list-outside list-disc pl-5">{children}</ul>
  ),
  ol: ({ children, start }: ComponentProps<"ol">) => (
    <ol className="list-outside list-decimal pl-5" start={start}>
      {children}
    </ol>
  ),
  li: ({ children }: ComponentProps<"li">) => <li className="py-0.5">{children}</li>,
  // A long code line makes the block scroll, and Chrome then makes it a Tab stop; -1 keeps the
  // keyboard out of the reading.
  pre: ({ children }: ComponentProps<"pre">) => (
    <pre
      tabIndex={-1}
      className="my-2 max-w-full overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-sm"
    >
      {children}
    </pre>
  ),
  code: ({ children }: ComponentProps<"code">) => (
    <code className="font-mono text-[0.9em]">{children}</code>
  ),
  inlineCode: ({ children }: ComponentProps<"code">) => (
    <code className="rounded bg-muted px-1 font-mono text-[0.9em]">{children}</code>
  ),
} as unknown as NonNullable<StreamdownProps["components"]>;

const NO_CONTROLS = { table: false, code: false, mermaid: false } as const;

function Plain({ text }: { text: string }) {
  return <div className="break-words whitespace-pre-wrap">{text}</div>;
}

class PlainOnError extends Component<{ text: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <Plain text={this.props.text} /> : this.props.children;
  }
}

export function AeSafeMarkdown({ text }: { text: string }) {
  // The web's own check: a reading it refuses draws plain even when the card says markdown.
  if (!aeSafeReading(text)) return <Plain text={text} />;
  return (
    <PlainOnError text={text}>
      <Streamdown
        className="ae-safe-markdown space-y-2 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_table]:w-full [&_th]:text-left [&_th]:font-semibold"
        mode="static"
        parseIncompleteMarkdown={false}
        dir="ltr"
        plugins={{}}
        controls={NO_CONTROLS}
        allowedElements={ALLOWED}
        unwrapDisallowed
        rehypePlugins={REHYPE}
        components={COMPONENTS}
      >
        {text}
      </Streamdown>
    </PlainOnError>
  );
}
