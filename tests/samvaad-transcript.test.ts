import { describe, expect, it } from "vitest";
import {
  MIN_SCORABLE_USER_CHARS,
  transcriptReady,
  type Transcript,
} from "../src/lib/domain/samvaad";

const assistantTurn = {
  speaker: "assistant" as const,
  text: "Make your point and support it.",
};

function makeTranscript(userText: string, includeAssistant = true): Transcript {
  const turns = [
    ...(includeAssistant ? [assistantTurn] : []),
    { speaker: "user" as const, text: userText },
  ];
  return {
    raw: turns.map((turn) => `${turn.speaker}: ${turn.text}`).join("\n"),
    parsed: true,
    turns,
  };
}

describe("transcript scoreability", () => {
  it("requires a parsed two-sided transcript with enough student speech", () => {
    expect(
      transcriptReady(makeTranscript("a".repeat(MIN_SCORABLE_USER_CHARS - 1))),
    ).toBe(false);
    expect(
      transcriptReady(makeTranscript("a".repeat(MIN_SCORABLE_USER_CHARS))),
    ).toBe(true);
  });

  it("normalizes whitespace before counting student speech", () => {
    expect(
      transcriptReady(
        makeTranscript(`  ${"a".repeat(MIN_SCORABLE_USER_CHARS - 1)}   `),
      ),
    ).toBe(false);
  });

  it("rejects unparsed or one-sided transcripts", () => {
    expect(
      transcriptReady({
        raw: "",
        turns: [],
        parsed: false,
      }),
    ).toBe(false);
    expect(
      transcriptReady(
        makeTranscript(
          "A long enough answer that still has no panel turn at all in the finalized transcript snapshot.",
          false,
        ),
      ),
    ).toBe(false);
  });
});
