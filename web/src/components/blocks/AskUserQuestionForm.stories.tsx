import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn, userEvent } from "storybook/test";
import { StoryQueryRouter } from "@/storybook/StoryProviders";
import { AskUserQuestionForm } from "./AskUserQuestionForm";

const meta = {
  title: "Components/Blocks/AskUserQuestionForm",
  component: AskUserQuestionForm,
  tags: ["visual-snapshot"],
  // The reading's markdown renderer queries and links, as it does inside the app.
  decorators: [
    (Story) => (
      <StoryQueryRouter>
        <Story />
      </StoryQueryRouter>
    ),
  ],
  args: {
    onSubmit: () => undefined,
    onReject: () => undefined,
  },
} satisfies Meta<typeof AskUserQuestionForm>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SingleSelectWithPreview: Story = {
  args: {
    questions: [
      {
        id: "layout",
        question: "How should the visual comparison be presented?",
        header: "Layout",
        multiSelect: false,
        options: [
          {
            label: "Side by side",
            description: "Show the expected and actual render together.",
            preview: "EXPECTED        ACTUAL\n[component]  ↔  [component]",
          },
          {
            label: "Overlay",
            description: "Blend changed pixels over the baseline.",
          },
        ],
      },
    ],
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(requiredElement(canvasElement, "#layout-Side\\ by\\ side"));
  },
};

export const MultiQuestionCarousel: Story = {
  args: {
    questions: [
      {
        id: "theme",
        question: "Which color scheme should be the baseline?",
        header: "Theme",
        multiSelect: false,
        options: [
          { label: "Light", description: "Use the default light palette." },
          { label: "Dark", description: "Use the dark palette." },
        ],
      },
      {
        id: "coverage",
        question: "Which states should this story cover?",
        header: "Coverage",
        multiSelect: true,
        options: [
          { label: "Default", description: "The resting component state." },
          { label: "Loading", description: "The state while work is in progress." },
          { label: "Error", description: "The recoverable failure state." },
        ],
      },
    ],
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(requiredElement(canvasElement, "#theme-Light"));
    await userEvent.click(requiredElement(canvasElement, '[data-testid="ask-user-question-next"]'));
    await userEvent.click(requiredElement(canvasElement, "#coverage-Loading"));
    await userEvent.click(requiredElement(canvasElement, "#coverage-Error"));
  },
};

const choices = (...labels: string[]) =>
  labels.map((label) => ({ label, description: `What "${label}" does.` }));

const reading = (question: string, text: string, labels: string[]): Story => ({
  args: {
    questions: [
      {
        question: text ? `${text}\n\nQuestion: ${question}` : question,
        header: "Review",
        multiSelect: false,
        options: choices(...labels),
      },
    ],
  },
});

export const ReadingTableFourOptions = reading(
  "Which of the five changes should be applied?",
  [
    "| # | What | Line | As written | Suggested |",
    "|---|---|---|---|---|",
    "| 1 | Typo | B9 | ~~only if after~~ | **only after** |",
    "| 2 | Term clash | B9 | ~~AI ready~~ | **AI Ready** |",
    '| 3 | Run-on | B9 | ~~one 41-word sentence~~ | **two sentences, split at "and, ideally"** |',
    "| 4 | Naming | B10 | ~~data agent~~ | **Data Agents** |",
    "| 5 | Claim strength | B10 | ~~only after~~ | **works best after** |",
  ].join("\n"),
  ["All five (Recommended)", "First four only", "Typo only", "Keep as written"],
);

export const ReadingTwoColumnTable = reading(
  "Merge pull request 719 now?",
  [
    "Pull request 719 is green and ready.",
    "| What it changes | Send it card, MCP choice cards, plan card and answered lines get the same frame as question cards, with one header, one reading box and one answered line |",
    "|---|---|",
    "| Review | 3 reviewers, 17 findings over three rounds, 0 high; 16 fixed, 1 low accepted |",
    "| Browser checks | Phone scroll probe passes; no overflow at 358 px and 760 px |",
    "| CI | 10 of 10 pass on the final head |",
  ].join("\n"),
  ["Merge now (Recommended)", "Hold"],
);

export const LongReadingThreeOptions = reading(
  "How should the failing import be fixed?",
  [
    "The nightly load stopped with this error:",
    "```\nKeyError: 'region' while reading the sales export, row 4182 of the second sheet, after the header check passed\n```",
    ...Array.from(
      { length: 24 },
      (_, i) => `${i + 1}. Step ${i + 1} ran and left its output unchanged.`,
    ),
    "See [the run log](https://example.com/runs/1) for the rest.",
  ].join("\n\n"),
  ["Rename the column", "Skip the sheet", "Stop the load"],
);

export const OneLineReadingTwoOptions = reading(
  "Deploy now?",
  "All checks are green on the release branch.",
  ["Deploy (Recommended)", "Wait"],
);

export const NoReading = reading("Which library should the chart use?", "", [
  "Recharts",
  "visx",
  "Plain SVG",
  "None",
]);

// The centered layout shrinks a story to its content; these fill the frame, as a card does.
const fillFrame: Story["decorators"] = [
  (Story) => (
    <div className="w-[min(44rem,calc(100vw-2rem))]">
      <Story />
    </div>
  ),
];

const withFill = (story: Story): Story => ({ ...story, decorators: fillFrame });

const FIX_DETAILS = [
  "Rename `region` to `area` in the loader and its tests.",
  "",
  "| File | Change | Why |",
  "|---|---|---|",
  "| `load_sales.py` | read `area` instead of `region` | the export renamed it |",
  "| `test_load_sales.py` | one fixture column renamed | keeps the test honest |",
  "",
  "```python",
  'frame = frame.rename(columns={"region": "area"})  # a long line that has to scroll inside the tile, not widen it',
  "```",
].join("\n");

export const DetailsInChoices: Story = {
  decorators: fillFrame,
  args: {
    questions: [
      {
        id: "fix",
        question: "How should the failing import be fixed?",
        header: "Fix",
        multiSelect: false,
        options: [
          { label: "Rename the column (Recommended)", description: FIX_DETAILS },
          {
            label: "Skip the sheet",
            description:
              "Drop the second sheet from the load.\n\nThe totals will miss that sheet until it is fixed. [The run log](https://example.com/runs/1) shows which rows.",
          },
          { label: "Stop the load", description: "Leave last night's data in place." },
        ],
      },
    ],
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      requiredElement(canvasElement, "#fix-Rename\\ the\\ column\\ \\(Recommended\\)"),
    );
  },
};

export const DetailsMultiSelect: Story = {
  decorators: fillFrame,
  args: {
    questions: [
      {
        id: "extras",
        question: "Which extras should ship with it?",
        header: "Extras",
        multiSelect: true,
        options: [
          { label: "Tests", description: "Cover the new path.\n\n- one unit test\n- one fixture" },
          {
            label: "Docs",
            description: "Update the guide.\n\nOne paragraph and a changelog line.",
          },
          {
            label: "Changelog",
            description:
              "Add a changelog line.\n\nOne line under today's date, linking the pull request.",
          },
          { label: "Nothing", description: "Ship the code alone." },
        ],
      },
    ],
  },
};

export const OwnerExampleOldStyle = withFill(
  reading(
    "Which of the two should be applied?",
    [
      "**Option A.** Rename the column in the loader.",
      "**Option B.** Skip the second sheet until it is fixed.",
    ].join("\n\n"),
    ["Option A (Recommended)", "Option B"],
  ),
);

export const ExplainMoreFooter: Story = {
  args: { ...NoReading.args, onExplainMore: () => undefined },
};

function requiredElement(root: HTMLElement, selector: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`Story element not found: ${selector}`);
  return element;
}

// A chat-shaped frame: a scroller about 600 px tall, so the fold's 40% rule has a real scroller.
const inChatFrame: Story["decorators"] = [
  (Story) => (
    <div
      data-testid="story-chat-scroller"
      className="h-[600px] w-[min(44rem,calc(100vw-2rem))] overflow-y-auto"
    >
      <Story />
    </div>
  ),
];

export const LongReadingFolded: Story = {
  decorators: inChatFrame,
  args: {
    questions: [
      {
        question: [
          "The nightly load stopped, and three fixes are on the table. What each one touches:",
          "| Fix | File | Risk | Effort |\n|---|---|---|---|\n| Rename the column | `load_sales.py` | low | 5 min |\n| Skip the sheet | `load_sales.py` | medium | 10 min |\n| Stop the load | `schedule.yml` | high | 1 min |",
          ...Array.from(
            { length: 14 },
            (_, i) =>
              `Step ${i + 1} ran and left its output unchanged, so nothing there explains the error.`,
          ),
          "See [the run log](https://example.com/runs/1) for the rest.",
          "Question: How should the failing import be fixed?",
        ].join("\n\n"),
        header: "Fix",
        multiSelect: false,
        options: choices("Rename the column", "Skip the sheet", "Stop the load"),
      },
    ],
  },
};

export const ShortReadingNotFolded: Story = {
  ...OneLineReadingTwoOptions,
  decorators: inChatFrame,
};

const ONE_TAP_QUESTION = "How should the failing import be fixed?";

/** One question, no choice has details: a tap on a choice sends at once. */
export const OneTapNoDetails: Story = {
  args: {
    onSubmit: fn(),
    questions: [
      {
        id: "fix",
        question: ONE_TAP_QUESTION,
        header: "Fix",
        multiSelect: false,
        options: [
          { label: "Rename the column (Recommended)", description: "Rename region to area." },
          { label: "Skip the sheet", description: "Drop the second sheet from the load." },
          { label: "Stop the load", description: "Leave last night's data in place." },
        ],
      },
    ],
  },
};

/** One question, a choice has details: the first tap picks, "Send this answer" sends. */
export const OneTapWithDetails: Story = {
  args: {
    onSubmit: fn(),
    questions: [
      {
        id: "fix",
        question: ONE_TAP_QUESTION,
        header: "Fix",
        multiSelect: false,
        options: [
          {
            label: "Rename the column (Recommended)",
            description:
              "Rename region to area in the loader and its tests.\n\n- **load_sales.py**: read `area` instead of `region`\n- **test_load_sales.py**: one fixture column renamed\n- Can be undone with one revert",
          },
          { label: "Skip the sheet", description: "Drop the second sheet from the load." },
          { label: "Stop the load", description: "Leave last night's data in place." },
        ],
      },
    ],
  },
};

/** The typed answer keeps Submit. */
export const OneTapOther: Story = {
  ...OneTapNoDetails,
  play: async ({ canvasElement }) => {
    await userEvent.click(
      requiredElement(canvasElement, '[data-testid="ask-user-question-custom-toggle"]'),
    );
  },
};

// Tile layout stories: one height per row, the Details button in the bottom row.
const tileQuestion = (id: string, options: { label: string; description: string }[]): Story => ({
  args: {
    onSubmit: fn(),
    questions: [
      {
        id,
        question: "Merge pull request 740 now?",
        header: "Merge 740",
        multiSelect: false,
        options,
      },
    ],
  },
});
const MORE = "\n\n- one line of details\n- another line";
const labelled = (count: number) =>
  Array.from({ length: count }, (_, at) => ({
    label: at === 0 ? "First choice (Recommended)" : `Choice number ${at + 1}`,
    description: `Summary of choice ${at + 1}.${MORE}`,
  }));

export const TilesThreeChoices = tileQuestion("tiles3", [
  { label: "Merge now (Recommended)", description: `Merge 740, justfile change included.${MORE}` },
  {
    label: "Merge, Codex cards keep Submit",
    description: `One more fix round first, then merge.${MORE}`,
  },
  { label: "Hold", description: `Leave 740 open.${MORE}` },
]);
export const TilesTwoChoices = tileQuestion("tiles2", labelled(2));
export const TilesFourChoices = tileQuestion("tiles4", labelled(4));
export const TilesSixChoices = tileQuestion("tiles6", labelled(6));
export const TilesLongName = tileQuestion("tileslong", [
  {
    label: "A choice whose name is sixty characters long, to show wrapping (Recommended)",
    description: `Short summary.${MORE}`,
  },
  { label: "Hold", description: `Leave it open.${MORE}` },
  { label: "Stop", description: `Stop here.${MORE}` },
]);

// Tiles at their own height: a long multi-line choice with the tag, two short ones, and a long
// summary with no line break (clamped to two lines, Details only when cut).
const wide = (story: Story): Story => ({ ...story, parameters: { layout: "fullscreen" } });
export const TilesOwnHeight = wide(
  tileQuestion("tilesown", [
    {
      label: "Open the PR (Recommended)",
      description: `Opens it ready, attaches it and starts the watchers.\n\nMerge still waits on your word. The reviews are done, the branch is pushed and rebased on main, and the checks have passed on the last push.`,
    },
    { label: "Open as draft", description: "Opens it as a draft." },
    { label: "Hold", description: "Open no PR yet." },
  ]),
);
export const TilesLongUnbroken = wide(
  tileQuestion("tileslongun", [
    {
      label: "Ship it",
      description:
        "Ship the change to every user now, with the rollout watched for an hour by the deploy watcher and rolled back by hand if any check on the dashboard turns red during that hour, then close the ticket.",
    },
    { label: "Hold", description: `Leave it.${MORE}` },
    { label: "Stop", description: "Stop here." },
  ]),
);

// Tap-to-send tiles (no choice has details) with long summaries that have no line break.
const LONGPARA =
  "Ship the change to every user now, with the rollout watched for an hour by the deploy watcher and rolled back by hand if any check on the dashboard turns red during that hour, then close the ticket and tell the team in the channel.";
export const TilesActionLong = wide(
  tileQuestion("tilesactlong", [
    { label: "Ship it now (Recommended)", description: LONGPARA },
    { label: "Ship it to a tenth first", description: LONGPARA },
    { label: "Hold", description: "Leave it." },
  ]),
);
