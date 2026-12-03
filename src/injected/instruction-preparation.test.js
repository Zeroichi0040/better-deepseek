// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { buildHiddenPrefix, planHiddenPrefix, preparePayloadInstructions, mutatePayload, extractMessageText, setMessageText } from "./payload-mutator.js";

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
    expect(state.markEntryInjected).toHaveBeenCalledTimes(1);
    expect(state.markEntryInjected).toHaveBeenCalledWith("s1", "always");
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

describe("payload instruction planning", () => {
  const makeOrdinaryState = () => {
    const state = makeState();
    state.pendingConfigSync = null;
    state.pendingQuoteContext = null;
    state.isNextVoiceMessage = false;
    state.config.activeCharacter = null;
    return state;
  };

  it.each([
    { chat_session_id: "s1", parent_message_id: null, prompt: "hello" },
    { chat_session_id: "s1", messages: [{ role: "user", content: "hello" }] },
    { chat_session_id: "s1", data: { messages: [{ role: "user", content: "hello" }] } },
    { chat_session_id: "s1", chat: { messages: [{ role: "user", content: "hello" }] } },
  ])("prepares the same first-turn text as inline mutation (%j)", (input) => {
    const state = makeOrdinaryState();
    const payload = JSON.parse(JSON.stringify(input));
    const now = new Date("2026-12-02T00:00:00Z");
    const plan = preparePayloadInstructions(payload, state, { now });
    expect(payload).toEqual(input);
    expect(plan.prompt).toBe("hello");
    expect(plan.text).toContain("CORE_SYS");
    expect(plan.isFirstTurn).toBe(true);
    expect(state.sessionUserMsgCounts).toEqual({});
    expect(state.markInjected).not.toHaveBeenCalled();
    mutatePayload(payload, state, { now });
    const actual = payload.prompt ?? payload.messages?.[0].content ??
      payload.data?.messages[0].content ?? payload.chat?.messages[0].content;
    expect(actual).toBe(plan.text + "\n\nhello");
    expect(state.markInjected).toHaveBeenCalledTimes(1);
  });

  it("uses the same interval and cached turn count for subsequent messages", () => {
    const state = makeOrdinaryState();
    state.config.systemPromptInjectionFrequency = "every_x";
    state.config.systemPromptInjectionInterval = 3;
    state.sessionUserMsgCounts.s1 = 3;
    const input = { chat_session_id: "s1", parent_message_id: 6, prompt: "Turn four" };
    const plan = preparePayloadInstructions(input, state);
    expect(plan.userMsgCount).toBe(4);
    expect(plan.isFirstTurn).toBe(false);
    expect(plan.text).toContain("CORE_SYS");
    expect(state.sessionUserMsgCounts.s1).toBe(3);
    mutatePayload(input, state);
    expect(input.prompt).toBe(plan.text + "\n\nTurn four");
    expect(state.sessionUserMsgCounts.s1).toBe(4);
  });

  it("does not mutate history while removing old transfer blocks from a preview", () => {
    const state = makeOrdinaryState();
    const input = { chat_session_id: "s1", messages: [
      { role: "user", content: "<BDS:CONFIG>old</BDS:CONFIG> first" },
      { role: "assistant", content: "reply" },
      { role: "user", content: "follow up" },
    ] };
    const snapshot = JSON.parse(JSON.stringify(input));
    const plan = preparePayloadInstructions(input, state);
    expect(plan.prompt).toBe("follow up");
    expect(plan.isFirstTurn).toBe(false);
    expect(plan.text).not.toContain("CORE_SYS");
    expect(input).toEqual(snapshot);
    expect(state.sessionUserMsgCounts).toEqual({});
  });

  it("does not allocate the turn counter on preview", () => {
    const state = makeOrdinaryState();
    delete state.sessionUserMsgCounts;
    const input = { chat_session_id: "s1", parent_message_id: null, prompt: "hello" };
    preparePayloadInstructions(input, state);
    expect(state.sessionUserMsgCounts).toBeUndefined();
    mutatePayload(input, state, { preview: true });
    expect(state.sessionUserMsgCounts).toBeUndefined();
    expect(state.markInjected).not.toHaveBeenCalled();
  });
});

describe("native message content preservation", () => {
  it("preserves non-text content parts in place while rewriting text", () => {
    const file = { type: "file", file_id: "fixture-file", text: "metadata" };
    const image = { type: "image_url", image_url: { url: "fixture" } };
    const message = { content: [file, { type: "text", text: "hello" }, image, { type: "text", text: "world" }] };
    expect(extractMessageText(message)).toBe("hello\nworld");
    setMessageText(message, "updated");
    expect(message.content).toEqual([file, { type: "text", text: "updated" }, image]);
    expect(message.content[0]).toBe(file);
    expect(message.content[2]).toBe(image);
  });

  it("keeps existing attachments when an inline prefix is due", () => {
    const state = makeState();
    state.pendingConfigSync = null;
    state.pendingQuoteContext = null;
    state.config.activeCharacter = null;
    const file = { type: "file", file_id: "fixture-file" };
    const input = { chat_session_id: "s1", messages: [{ role: "user", content: [
      { type: "text", text: "hello" }, file,
    ] }] };
    mutatePayload(input, state);
    expect(input.messages[0].content[0].text).toContain("CORE_SYS");
    expect(input.messages[0].content[1]).toBe(file);
  });

  it("retains attachments when old settings-transfer text is cleaned from history", () => {
    const state = makeState();
    state.pendingConfigSync = null;
    const file = { type: "file", file_id: "fixture-old" };
    const input = { chat_session_id: "s1", messages: [
      { role: "user", content: [{ type: "text", text: "<BDS:CONFIG>old</BDS:CONFIG> hi" }, file] },
      { role: "assistant", content: "reply" },
      { role: "user", content: "hello again" },
    ] };
    mutatePayload(input, state);
    expect(input.messages[0].content).toEqual([{ type: "text", text: "hi" }, file]);
  });
});
