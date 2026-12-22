import { Fragment, useMemo } from "react";
import { SessionAwareAnchor } from "@/components/blocks/AeSessionLink";
import { aeLinkParts, aeLinkTitle } from "@/lib/aeLinkLabel";

/**
 * A card's plain words with its web links live: each shows its page's name, the full address on
 * hover, and opens in a new tab (the default browser from the desktop app). A link to a chat
 * switches to it in the app and shows the chat's title.
 */
export function AeLinkedText({ text }: { text: string }) {
  const parts = useMemo(() => aeLinkParts(text), [text]);
  return parts.map((part, index) =>
    "href" in part ? (
      // oxlint-disable-next-line no-array-index-key -- parts of one fixed text, never reordered
      <SessionAwareAnchor key={index} href={part.href} title={aeLinkTitle(part.href)}>
        {part.label}
      </SessionAwareAnchor>
    ) : (
      // oxlint-disable-next-line no-array-index-key -- parts of one fixed text, never reordered
      <Fragment key={index}>{part.text}</Fragment>
    ),
  );
}
