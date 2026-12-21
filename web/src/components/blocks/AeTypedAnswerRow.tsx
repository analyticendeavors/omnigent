// AE: the reply box under a choice pop-up's tiles (omnigent-ae, 2026-12-21). The owner types
// their own answer when no tile fits; `@/lib/aeTypedAnswer` says where the words go. The box
// grows with its text, to four lines, so a dictated sentence stays in view on a phone.

import { useState } from "react";
import { AE_BTN, AE_BTN_MAIN } from "@/lib/aeButtonLook";
import { AE_TYPED_MAX, aeTypedWords, type AeTypedMode } from "@/lib/aeTypedAnswer";
import { cn } from "@/lib/utils";

const BOX =
  "field-sizing-content max-h-24 min-h-[30px] min-w-0 flex-1 basis-[200px] resize-none rounded-lg border border-input bg-black/[0.04] px-2.5 py-[5px] text-[13px] leading-[18px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11 max-md:py-3 dark:border-[#4a4d57] dark:bg-black/[0.18]";

const PLACEHOLDER: Record<AeTypedMode, string> = {
  answer: "Or type your own answer…",
  decline: "Or say no, and what to do instead…",
};

const LABEL: Record<AeTypedMode, string> = {
  answer: "Your own answer",
  decline: "Decline, and say what to do instead",
};

export function AeTypedAnswerRow({
  mode,
  draft,
  disabled,
  onSend,
}: {
  mode: AeTypedMode;
  /** Words of an answer the server refused: the box opens with them. */
  draft?: string;
  /** The pop-up was answered: the box and the button go quiet. */
  disabled: boolean;
  onSend: (words: string) => void;
}) {
  const [text, setText] = useState(draft ?? "");
  const words = aeTypedWords(text);
  const send = () => {
    if (disabled || !words) return;
    onSend(words);
  };
  return (
    <div className="flex flex-wrap items-center justify-end gap-2" data-testid="ae-typed-answer">
      <textarea
        rows={1}
        value={text}
        disabled={disabled}
        maxLength={AE_TYPED_MAX}
        enterKeyHint="send"
        aria-label={LABEL[mode]}
        placeholder={PLACEHOLDER[mode]}
        className={BOX}
        data-testid="ae-typed-answer-box"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          // Enter sends; Shift+Enter adds a line. Enter must not reach the form around the card.
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          send();
        }}
      />
      <button
        type="button"
        className={cn(AE_BTN, AE_BTN_MAIN)}
        disabled={disabled || !words}
        onClick={send}
        data-testid="ae-typed-answer-send"
      >
        Send
      </button>
    </div>
  );
}
