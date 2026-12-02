import type { Meta, StoryObj } from "@storybook/react-vite";
import { MemoryRouter } from "react-router-dom";
import { aeAskCardOf, aeMasterCardOf } from "@/lib/aeMasterCard";
import { askSchema, cardSchema, LOGIN_CHOICES } from "@/lib/aeMasterCardFixture";
import { AeAnsweredAsk, AeAnsweredQuestion, AeAskCard, AeQuestionCard } from "./AeQuestionCard";

const relay = (extra: Record<string, unknown>) => aeMasterCardOf(cardSchema(LOGIN_CHOICES, extra))!;
const ask = (reading: string) =>
  aeAskCardOf(
    askSchema(
      [
        { label: "Fix the clock first", means: "Freeze time in the test", recommended: true },
        { label: "Raise the timeout", means: "Wait up to ten seconds" },
      ],
      { walk: true, session: true, waited: "2d 14h", extra: { reading } },
    ),
  )!;

const noop = () => undefined;
const paragraph = (n: number) =>
  `Step ${n}: the login test fails when the token expires between the two calls, so the second request is sent with a stale header and the server answers 401. The retry helper does not refresh it.`;
const longText = Array.from({ length: 20 }, (_, i) => paragraph(i + 1)).join("\n\n");
const URL_TOKEN = `https://example.test/${"a1b2c3d4".repeat(37)}`;

const meta = {
  title: "Components/Blocks/AeQuestionCard",
  decorators: [
    (Story) => (
      <MemoryRouter>
        <div className="mx-auto w-full max-w-3xl p-4">
          <Story />
        </div>
      </MemoryRouter>
    ),
  ],
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const RelayReadingShort: Story = {
  render: () => (
    <AeQuestionCard
      card={relay({
        reading:
          "The test fails about one run in five.\n\n| run | result |\n|---|---|\n| 1 | pass |\n| 2 | 401 |\n\nIt only fails on slow machines.",
      })}
      onChoose={noop}
    />
  ),
};

export const RelayReadingLong: Story = {
  render: () => (
    <AeQuestionCard
      card={relay({ reading: `${longText.slice(0, 3500)}\n\n${URL_TOKEN}` })}
      onChoose={noop}
    />
  ),
};

export const RelayReadingMarkup: Story = {
  render: () => (
    <AeQuestionCard
      card={relay({
        reading: [
          "[Approve](https://evil.example)",
          "![x](https://evil.example/pixel)",
          '<img src=x onerror="alert(1)">',
          '<a href="https://evil.example">go</a>',
          "`src/app.py`",
        ].join("\n"),
      })}
      onChoose={noop}
    />
  ),
};

export const RelayReadingNote: Story = {
  render: () => <AeQuestionCard card={relay({ has_reading: true })} onChoose={noop} />,
};

export const AskReadingTable: Story = {
  render: () => (
    <AeAskCard
      card={ask(
        "| Option | Cost | Risk | Time |\n|---|---|---|---|\n| A | low | low | 1h |\n| B | mid | low | 2h |\n| C | mid | mid | 3h |\n| D | high | low | 4h |\n| E | high | mid | 5h |\n| F | high | high | 6h |\n\n- Renames the helper\n- Moves the test\n- Keeps the old name for one release",
      )}
      onChoose={noop}
    />
  ),
};

export const AskReadingLong: Story = {
  render: () => (
    <AeAskCard card={ask(longText.slice(0, 3900).replace(/\n\n/g, "\n\n- "))} onChoose={noop} />
  ),
};

export const AnsweredRelayReading: Story = {
  render: () => {
    const card = relay({ reading: "What the session wrote above its question." });
    return (
      <AeAnsweredQuestion
        card={card}
        response={{ action: "accept", content: { choice: card.choices[0].value } }}
      />
    );
  },
};

export const AnsweredAskReading: Story = {
  render: () => {
    const card = ask("**What** the master chat wrote.");
    return (
      <AeAnsweredAsk
        card={card}
        response={{ action: "accept", content: { choice: card.choices[0].value } }}
      />
    );
  },
};
