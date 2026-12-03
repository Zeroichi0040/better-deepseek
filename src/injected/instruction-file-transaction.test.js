import { describe, expect, it } from "vitest";
import {
  prepareInstructionFile, beginInstructionUpload, confirmInstructionUpload,
  checkInstructionFileDelivery, beginInstructionFileSend, finishInstructionFileSend,
  cancelInstructionFile, INSTRUCTION_FILE_TTL_MS,
} from "./instruction-file-transaction.js";

const preparedAt = 10000;
const plan = {
  conversationId: "chat-1", userMsgCount: 2, isFirstTurn: false,
  prompt: "hello", text: "instructions", preparedAt,
};
const scope = "composer-1";
const filename = "better-deepseek-instructions.txt";
const native = { scope, filename, fileId: "native-id" };
const evidence = { scope, actualPlan: plan, referenceIds: ["user-file", "native-id"], now: preparedAt + 1 };
const prepare = () => prepareInstructionFile(plan, { scope, filename });
const upload = () => beginInstructionUpload(prepare());
const ready = () => confirmInstructionUpload(upload(), native);

describe("verified native instruction attachment lifecycle", () => {
  it("skips empty instructions instead of creating a file", () => {
    expect(prepareInstructionFile({ ...plan, text: "" }, { scope, filename })).toBeNull();
  });
  it("does not authorize staging or uploading alone", () => {
    expect(checkInstructionFileDelivery(prepare(), evidence).ok).toBe(false);
    expect(checkInstructionFileDelivery(upload(), evidence).ok).toBe(false);
  });
  it("requires the specific generated file and composer on upload", () => {
    const stage = upload();
    expect(confirmInstructionUpload(stage, { ...native, filename: "other.txt" })).toBe(stage);
    expect(confirmInstructionUpload(stage, { ...native, scope: "other" })).toBe(stage);
    expect(confirmInstructionUpload(stage, { ...native, fileId: "" })).toBe(stage);
  });
  it("accepts the exact ready file alongside unrelated attachments", () => {
    expect(checkInstructionFileDelivery(ready(), evidence)).toEqual({ ok: true, reason: "" });
  });
  it("does not mistake a different file or an absent reference list for readiness", () => {
    expect(checkInstructionFileDelivery(ready(), { ...evidence, referenceIds: ["user-file"] }).reason).toBe("attachment_missing");
    expect(checkInstructionFileDelivery(ready(), { ...evidence, referenceIds: undefined }).reason).toBe("attachment_missing");
  });
  it.each([
    { prompt: "changed" }, { text: "different instructions" },
    { conversationId: "chat-2" }, { userMsgCount: 3 },
    { isFirstTurn: true }, { preparedAt: preparedAt + 1 },
  ])("rejects a stale plan (%j)", (changed) => {
    expect(checkInstructionFileDelivery(ready(), {
      ...evidence, actualPlan: { ...plan, ...changed },
    }).reason).toBe("instructions_changed");
  });
  it("rejects a different composer and expired stage", () => {
    expect(checkInstructionFileDelivery(ready(), { ...evidence, scope: "composer-2" }).reason).toBe("composer_changed");
    expect(checkInstructionFileDelivery(ready(), { ...evidence, now: preparedAt + INSTRUCTION_FILE_TTL_MS + 1 }).reason).toBe("expired");
  });
  it("reservations are single-use and successful delivery releases sensitive data", () => {
    const first = beginInstructionFileSend(ready(), evidence);
    expect(first.ok).toBe(true);
    expect(first.stage.phase).toBe("sending");
    expect(beginInstructionFileSend(first.stage, evidence).ok).toBe(false);
    const done = finishInstructionFileSend(first.stage, true);
    expect(done.phase).toBe("delivered");
    expect(done.plan).toBeNull();
    expect(done.fileId).toBeNull();
  });
  it("failure and cancellation cannot be reused as proof", () => {
    const failure = finishInstructionFileSend(beginInstructionFileSend(ready(), evidence).stage, false);
    const cancelled = cancelInstructionFile(ready());
    expect(failure.phase).toBe("failed");
    expect(cancelled.phase).toBe("cancelled");
    expect(failure.plan).toBeNull();
    expect(cancelled.plan).toBeNull();
    expect(checkInstructionFileDelivery(failure, evidence).ok).toBe(false);
    expect(checkInstructionFileDelivery(cancelled, evidence).ok).toBe(false);
  });
});
