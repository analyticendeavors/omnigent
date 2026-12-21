// Plain-English help for the preset and family settings (omnigent-ae, 2026-10-26).
// One table: every control in Settings > Roles, Settings > Chat > Spend and
// Pin a lead's family, and the controls whose effect is not clear from their label, has an entry here. `tooltip` entries show in an info
// icon placed on a line that already exists; `existing` entries keep the hint
// line the control already had (the text is repeated here so the test can
// check it). The slot cap parameters are described in the policy registry
// (packages/ae_omni_policies registry.py), not here.

export const AE_HINT_MAX = 140;

/** The cost cap on one preset review, as the Settings text shows it. */
export const AE_INSIGHTS_COST_CAP = "$2";

export interface AeSettingHint {
  /** The control as the page labels it. */
  label: string;
  /** What the control does and the effect of each choice, for the info icon. */
  hint: string;
  /** "tooltip": shown by AeHint. "existing": the page already shows this line. */
  source: "tooltip" | "existing";
}

/** The one-line description under "Spend shows" on a desktop window; the hint below is its phone tooltip. */
export const AE_SPEND_SHORT =
  "Tokens (default): new input plus output. Cost: API-rate estimate. Both: each. Off: none.";
/** The one-line description under "Pin a lead's family". */
export const AE_PIN_FAMILY_SHORT =
  "Ask each time (default), take the whole family always, or pin only the parent.";

const EFFORT = "Effort: low is fastest, max is slowest.";

export const AE_SETTING_HINTS = {
  "roles.presets": {
    label: "Presets",
    hint: "Click a preset to edit it. Your default starts every new session. Pin a preset to keep it in the row.",
    source: "tooltip",
  },
  "roles.lead": {
    label: "Lead",
    hint: `The session you talk to. Session model (default) keeps the chat model. Auto: the lead names its own. ${EFFORT}`,
    source: "tooltip",
  },
  "roles.planner": {
    label: "Planner",
    hint: `Design, root cause. Claude, Codex or Auto. Codex is skipped on Own subagents only. ${EFFORT}`,
    source: "tooltip",
  },
  "roles.reviewer": {
    label: "Reviewer",
    hint: "Checks finished work. Up to 3 reviewers, each a Claude or Codex model and effort. Reviewer 1 always runs, so risky personas are off there.",
    source: "tooltip",
  },
  "roles.builder": {
    label: "Builder",
    hint: `Writes code. Claude, Codex or Auto. Codex is skipped on Own subagents only. ${EFFORT}`,
    source: "tooltip",
  },
  "roles.helper": {
    label: "Helper",
    hint: `Watches, polls, commits. Claude, Codex or Auto. Codex is skipped on Own subagents only. ${EFFORT}`,
    source: "tooltip",
  },
  "reviewer.older": {
    label: "Older models",
    hint: "Earlier versions sit under Older models. The group with the model you use now opens on its own, so it is never hidden.",
    source: "tooltip",
  },
  personas: {
    label: "Reviewer personas",
    hint: "Reusable reviewer briefs. Built-in ones are read-only: duplicate one to change it. You can keep up to 20 of your own.",
    source: "tooltip",
  },
  "persona.name": {
    label: "Persona name",
    hint: "What the persona is called in the reviewer list and in the lead's notice. Up to 40 characters, one line.",
    source: "tooltip",
  },
  "persona.purpose": {
    label: "Persona purpose",
    hint: "One line on what this reviewer checks. The lead reads it beside the reviewer. Up to 200 characters.",
    source: "tooltip",
  },
  "persona.model": {
    label: "Persona model",
    hint: "The model it reviews on. A reviewer's own model wins. Left empty (default): the reviewer's, else the lead's pick.",
    source: "tooltip",
  },
  "persona.effort": {
    label: "Persona effort",
    hint: "How hard it thinks. Effort: low is fastest, max is slowest. A reviewer's own effort wins. Left empty (default): the reviewer's.",
    source: "tooltip",
  },
  "persona.when": {
    label: "Persona runs",
    hint: "Always (default): at every final review. Only if the diff is risky: skipped unless the trigger fits. Not for Reviewer 1.",
    source: "tooltip",
  },
  "persona.trigger": {
    label: "Persona trigger",
    hint: "For a persona that runs only if risky: what in a diff makes it worth running. The lead reads it. Up to 200 characters.",
    source: "tooltip",
  },
  "persona.instructions": {
    label: "Persona instructions",
    hint: "What the reviewer is told, copied word for word into its brief. Up to 1000 characters; line breaks are kept.",
    source: "tooltip",
  },
  "reviewer.add": {
    label: "Adding reviewers",
    hint: "Adds a reviewer, up to 3. The new one is Codex on its Sol model if ready, else a Claude model not used yet. The x removes one.",
    source: "tooltip",
  },
  "rules.raise_or_lower": {
    label: "Raise a stuck child, or lower the lead",
    hint: "Off: the lead never changes a model or effort. Tell me after (default): it does, then says so. Ask first: it asks you each time.",
    source: "tooltip",
  },
  "rules.lead_steps_down": {
    label: "Lead steps down for mechanical work",
    hint: "On (default): the lead may lower its own model for routine work such as watching CI. Off: it keeps its model.",
    source: "tooltip",
  },
  "rules.auto_raises": {
    label: "Automatic raises per child",
    hint: "Raises per child without asking, 0 to 3 (default 1). Past that, each raise asks you. Ask first ignores it.",
    source: "tooltip",
  },
  "rules.helpers": {
    label: "Helpers",
    hint: "Any agent or session (default): the lead may bring in other agents. Own subagents only: it keeps work in its own subagents.",
    source: "tooltip",
  },
  "rules.review_merge": {
    label: "With more than one reviewer",
    hint: "One merged verdict (default): a single combined report. Each list, then verdict: every reviewer's findings first.",
    source: "tooltip",
  },
  "rules.reviewer_unavailable": {
    label: "A reviewer is offline or not set up",
    hint: "Run the rest, tell me (default): the others run and you are told. Ask me: the lead asks you before the review.",
    source: "tooltip",
  },
  "nudge.update": {
    label: "Update to a newer model",
    hint: "Switches this row to the newer model in the same family and keeps its effort. Undo puts it back. Nothing changes until you click.",
    source: "tooltip",
  },
  "nudge.update_all": {
    label: "Update all",
    hint: "Switches every listed row to its newer model, each keeping its effort. Undo all puts them back. Nothing is saved until you press Save.",
    source: "tooltip",
  },
  "roles.apply_start_on": {
    label: "Apply START ON lines",
    hint: 'When a session\'s first message has a line starting "START ON:", set its preset, or its model and effort, before the first turn.',
    source: "existing",
  },
  "preset.when_to_use": {
    label: "When to use",
    hint: "A sentence the lead reads when a session is set to Lead picks, to choose this preset. Not used for other sessions.",
    source: "tooltip",
  },
  "preset.shortcut": {
    label: "Shortcut",
    hint: "Alt plus the preset's place in the list, for the first 9. Drag a preset in All presets to change its number.",
    source: "tooltip",
  },
  "preset.default": {
    label: "Make my default",
    hint: "Your default preset starts every new session. Only one preset is the default; choosing another replaces it.",
    source: "tooltip",
  },
  "insights.enabled": {
    label: "Collect run logs and review presets",
    hint: "Records each run's preset, roles, models, time, cost, raises, step-downs, hangs and review results. Stored on the server only.",
    source: "existing",
  },
  "insights.show": {
    label: "Presets card shows",
    hint: "Both (default): cost and tokens. Cost: API-rate estimate. Tokens: what a subscription uses up. The card is in Admin Center.",
    source: "tooltip",
  },
  "insights.frequency": {
    label: "How often",
    hint: "Every 2 weeks (default). Monthly runs the first Monday 07:00; Run now mid-month can push the next review out up to 8 weeks.",
    source: "tooltip",
  },
  "insights.reviewer": {
    label: "Reviewer",
    hint: `Default planner, capped at ${AE_INSIGHTS_COST_CAP} per run`,
    source: "existing",
  },
  "insights.scope": {
    label: "Presets it reviews",
    hint: "All (default): starters, yours and every user's presets. Own: starters and your presets only. Only admins can choose.",
    source: "tooltip",
  },
  "insights.run_now": {
    label: "Run now",
    hint: `Starts a review now. It counts as a review (Monthly can slip up to 8 weeks) and is capped at ${AE_INSIGHTS_COST_CAP}.`,
    source: "tooltip",
  },
  "insights.apply_all": {
    label: "Apply all",
    hint: "Applies every waiting item from the latest review. Skips any whose field changed and any two that change one field. Each keeps its Undo.",
    source: "tooltip",
  },
  "chat.spend_display": {
    label: "Spend shows",
    hint: "Tokens (default): new input plus output, cache reads excluded. Cost: API-rate estimate. Both: each. Off: no spend shown.",
    source: "existing",
  },
  "chat.badge_scope": {
    label: "App icon badge counts",
    hint: "Top-level sessions (default): working solo and parent sessions. All sessions: working child and helper sessions too. Saved on this device.",
    source: "existing",
  },
  "chat.pin_family": {
    label: "Pin a lead's family",
    hint: "Ask (default): choose each time. Whole family: pins its open sessions too, or none if spots run short. Parent: lead only.",
    source: "existing",
  },
  "family.child_prompts": {
    label: "Child prompts in this chat",
    hint: "Questions and permission prompts from sessions this chat started show in its action dock, with their buttons. Default: on.",
    source: "existing",
  },
  "family.relay": {
    label: "Lead relays answers to child questions",
    hint: "The lead may pass your answer to a child's question. It can never approve tool use or MCP writes for a child. Default: on.",
    source: "existing",
  },
  "family.handoff": {
    label: "Suggest compacting at",
    hint: "Past this many thousand tokens, a chat shows a Compact card above the composer and in the rail. Default: 300. Off: never.",
    source: "existing",
  },
  "master.brief": {
    label: "Morning brief",
    hint: "Weekdays at this time (server zone), the master chat posts one brief: slots, what waits on you, the deploy. Default: 08:00. Off: none.",
    source: "tooltip",
  },
  "master.alerts": {
    label: "Live card",
    hint: "On: a live status card tops the master chat and stopped sessions post no note. Off: no card and no polling. Default: on.",
    source: "tooltip",
  },
  "master.cards_per_call": {
    label: "Card by card",
    hint: "On: the master chat's walk shows one card per tool call, so a long walk never times out. Off: all cards in one call. Default: off.",
    source: "tooltip",
  },
  "chat.suggestion_keys": {
    label: "Suggestion keys",
    hint: "Next and Previous step through the composer's suggestions when it offers several. Defaults Alt+] and Alt+[. Change records a new combo.",
    source: "tooltip",
  },
  "chat.session_list_reset": {
    label: "Session list",
    hint: "Reset manual order clears your saved order, so sessions list newest first. Undo shows for 8 seconds.",
    source: "tooltip",
  },
  "voice.mode": {
    label: "Voice mode",
    hint: "Hands-free: the mic listens, a pause sends, replies are spoken, a tap stops a reply. Off by default; per chat.",
    source: "tooltip",
  },
  "voice.speak": {
    label: "Speak replies",
    hint: "Reads each reply in this chat aloud as it arrives. Code blocks, formatting and the TLDR recap are skipped. Off by default.",
    source: "existing",
  },
  "voice.fast": {
    label: "Fast answers",
    hint: "While replies are spoken this chat answers at low effort, then goes back to its old effort when speaking turns off. On by default.",
    source: "existing",
  },
  "voice.fast_model": {
    label: "Fast model",
    hint: "Voice mode runs this chat on this model, then back on its own when Voice mode ends; a model you pick yourself stays. Default: newest Sonnet.",
    source: "tooltip",
  },
  "voice.chat_voice": {
    label: "Voice chat voice",
    hint: "The voice Voice mode speaks with. Rocky's voice is slower, so the default is the fastest natural voice. Saved per device.",
    source: "tooltip",
  },
  "voice.snips": {
    label: "Send snips",
    hint: "Voice mode only: a picture you attach gets a spoken Got it. and goes with your next sentence, or alone after 10 s as Note this. Per device.",
    source: "tooltip",
  },
  "voice.mic_while_speaking": {
    label: "Mic while speaking",
    hint: "On: the mic stays open while a reply plays; speaking stops it, as does Ctrl+Alt+V (Cmd+Opt+V on Mac). Default: off. Per device.",
    source: "tooltip",
  },
  "voice.meter": {
    label: "Level meter",
    hint: "Draws live mic levels. On iPhone it can stop the mic hearing you, so it is off there. Default: off on iPhone, on elsewhere. Per device.",
    source: "tooltip",
  },
  "voice.server_stt": {
    label: "Transcribe on the box",
    hint: "On iPhone, the box turns your voice into text. Turn off to use Apple's recognizer.",
    source: "tooltip",
  },
  "voice.voice": {
    label: "Voice",
    hint: "Natural voices come from the server when it has them; others are this device's. Saved per device. Default: first natural voice, else best.",
    source: "existing",
  },
  "voice.rate": {
    label: "Speed",
    hint: "How fast replies are read. Normal is the default; Faster is 1.25 times, Fastest 1.5 times.",
    source: "existing",
  },
  "voice.microphone": {
    label: "Microphone",
    hint: "Microphone for dictation and Voice mode. Saved on this device; a change applies the next time the mic starts. Default: System default.",
    source: "tooltip",
  },
  "voice.start": {
    label: "Voice mode",
    hint: "Tap to talk: the mic listens, your first sentence starts the chat, and the chat opens with Voice mode on so the reply is spoken.",
    source: "tooltip",
  },
  "voice.speaker": {
    label: "Speaker",
    hint: "Where Natural (cloud) voices play. This device voices always use the system default. Saved on this device. Default: System default.",
    source: "tooltip",
  },
  "voice.log": {
    label: "Add voice log to message",
    hint: "Puts the last two minutes of voice events into the message box to send to the agent. Nothing goes to the chat until you send.",
    source: "tooltip",
  },
  "voice.log_send": {
    label: "Send voice log",
    hint: "Sends the last two minutes of voice events to the server so a mic problem can be read later. Also sent when Voice mode hits trouble or ends.",
    source: "tooltip",
  },
} as const satisfies Record<string, AeSettingHint>;

export type AeSettingHintId = keyof typeof AE_SETTING_HINTS;

export function aeHint(id: AeSettingHintId): string {
  return AE_SETTING_HINTS[id].hint;
}
