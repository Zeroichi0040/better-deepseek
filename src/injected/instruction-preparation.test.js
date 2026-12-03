// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { buildHiddenPrefix, planHiddenPrefix } from "./payload-mutator.js";

function makeState() {
  return {
    config: {
      systemPrompt: "CORE_SYS",
      systemPromptEntries: [],
      skills: [],
      memories: [],
      followUpSuggestions: false,
      injectSystemDateTime: false,
      activeCharacter: { name: "Test", content: "Character instructions" },
    },
    sessionUserMsgCounts: {},
    markInjected: vi.fn(),
    markEntryInjected: vi.fn(),
    setLastChar: vi.fn(),
    pendingConfigSync: "<BDS:CONFIG>config</BDS:CONFIG>",
    pendingQuoteContext: { text: "A quoted answer" },
    isNextVoiceMessage: true,
  };
}

describe("instruction preparation", () => {
  it("builds without consuming one-shot context or marking injections", () => {
    const state = makeState();
    const quote = state.pendingQuoteContext;
    const plan = planHiddenPrefix("hello", "s1", state, true);
    expect(plan.text).toContain("CORE_SYS");
    expect(plan.text).toContain("Character instructions");
    expect(plan.text).toContain("config</BDS:CONFIG>");
    expect(state.markInjected).not.toHaveBeenCalled();
    expect(state.setLastChar).not.toHaveBeenCalled();
    expect(state.pendingQuoteContext).toBe(quote);
    expect(state.pendingConfigSync).toContain("config");
    expect(state.isNextVoiceMessage).toBe(true);
    expect(plan.commit()).toBe(true);
    expect(state.markInjected).toHaveBeenCalledWith("s1");
    expect(state.setLastChar).toHaveBeenCalledWith("s1", "Test");
    expect(state.pendingQuoteContext).toBeNull();
    expect(state.pendingConfigSync).toBeNull();
    expect(state.isNextVoiceMessage).toBe(false);
    expect(plan.commit()).toBe(false);
    expect(state.markInjected).toHaveBeenCalledTimes(1);
  });

  it("does not discard context staged after preparation", () => {
    const state = makeState();
    const plan = planHiddenPrefix("hello", "s1", state, true);
    const replacement = { text: "New quote" };
    state.pendingQuoteContext = replacement;
    state.pendingConfigSync = "<BDS:CONFIG>new</BDS:CONFIG>";
    plan.commit();
    expect(state.pendingQuoteContext).toBe(replacement);
    expect(state.pendingConfigSync).toContain(">new<");
  });

  it("preserves the existing preview and inline wrapper contract", () => {
    const state = makeState();
    const now = new Date("2026-12-02T00:00:00Z");
    const args = ["hello", "s1", state, true, null, null];
    const text = buildHiddenPrefix(...args, { preview: true, now });
    expect(state.markInjected).not.toHaveBeenCalled();
    expect(buildHiddenPrefix(...args, { now })).toBe(text);
    expect(state.markInjected).toHaveBeenCalledTimes(1);
  });

  it("defers multi-prompt scheduling marks", () => {
    const state = makeState();
    state.config.systemPromptEntries = [
      { id: "always", content: "ALWAYS", schedule: { type: "always" } },
      { id: "first", content: "FIRST", schedule: { type: "first" } },
    ];
    const plan = planHiddenPrefix("hello", "s1", state, false, null, null, {
      userMsgCount: 2, isFirstMessage: false,
    });
    expect(plan.text).toContain("ALWAYS");
    expect(plan.text).not.toContain("FIRST");
    expect(state.markEntryInjected).not.toHaveBeenCalled();
    plan.commit();
    expect(state.markEntryInjected).toHaveBeenCalledExactlyOnceWith("s1", "always");
  });

  it("defers starting a research run until commit", () => {
    const state = makeState();
    state.config.deepResearch = { enabled: true, runId: "research-1" };
    const listener = vi.fn();
    window.addEventListener("bds:deep-research-started", listener);
    try {
      const plan = planHiddenPrefix("hello", "s1", state, true);
      expect(plan.text).toContain("research-1");
      expect(state.config.deepResearch.enabled).toBe(true);
      expect(listener).not.toHaveBeenCalled();
      plan.commit();
      expect(state.config.deepResearch.enabled).toBe(false);
      expect(listener).toHaveBeenCalledTimes(1);
      plan.commit();
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("bds:deep-research-started", listener);
    }
  });
});
