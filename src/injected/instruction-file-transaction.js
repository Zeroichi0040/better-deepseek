/**
 * Native instruction attachment lifecycle, independent of the host's private
 * request schema. The native adapter must supply genuine upload/readiness and
 * message-reference evidence. No file IDs are synthesized and this module never
 * sends a request, clicks a control, or modifies telemetry.
 *
 * Keep the prototype separate until the live adapter contract is verified.
 */
export const INSTRUCTION_FILE_TTL_MS = 10 * 60 * 1000;

function validString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function validPlan(plan) {
  return plan && validString(plan.conversationId) &&
    Number.isInteger(plan.userMsgCount) && plan.userMsgCount >= 0 &&
    typeof plan.isFirstTurn === "boolean" && typeof plan.prompt === "string" &&
    validString(plan.text) && Number.isFinite(plan.preparedAt);
}

function snapshotPlan(plan) {
  return Object.freeze({
    conversationId: plan.conversationId,
    userMsgCount: plan.userMsgCount,
    isFirstTurn: plan.isFirstTurn,
    prompt: plan.prompt,
    text: plan.text,
    preparedAt: plan.preparedAt,
  });
}

function samePlan(a, b) {
  return validPlan(b) &&
    a.conversationId === b.conversationId &&
    a.userMsgCount === b.userMsgCount &&
    a.isFirstTurn === b.isFirstTurn &&
    a.prompt === b.prompt &&
    a.text === b.text &&
    a.preparedAt === b.preparedAt;
}

function transition(stage, changes) {
  return Object.freeze({ ...stage, ...changes });
}

/**
 * scope must identify a particular native composer, not just the draft text.
 * filename must be the actual generated file's name for this transaction.
 */
export function prepareInstructionFile(plan, { scope, filename } = {}) {
  if (!validPlan(plan) || !validString(scope) || !validString(filename) ||
      !filename.toLowerCase().endsWith(".txt")) return null;
  return Object.freeze({
    phase: "prepared",
    scope,
    filename,
    plan: snapshotPlan(plan),
    fileId: null,
  });
}

export function beginInstructionUpload(stage) {
  return stage?.phase === "prepared" ? transition(stage, { phase: "uploading" }) : stage;
}

/**
 * Call only after the native host reports upload/processing success for this
 * generated file. A File object, input.files, filename alone, a disabled send
 * button becoming enabled, or any unrelated attachment is NOT sufficient.
 */
export function confirmInstructionUpload(stage, evidence) {
  if (stage?.phase !== "uploading" || !evidence ||
      evidence.scope !== stage.scope || evidence.filename !== stage.filename ||
      !validString(evidence.fileId)) return stage;
  return transition(stage, { phase: "ready", fileId: evidence.fileId });
}

/**
 * The adapter supplies referenceIds taken from the ACTUAL native request,
 * never inferred from attachment count or written into the request by BDS.
 * Recompute actualPlan with the stage's preparedAt timestamp.
 */
export function checkInstructionFileDelivery(stage, {
  scope, actualPlan, referenceIds, now = Date.now(),
} = {}) {
  if (!stage || stage.phase !== "ready") return { ok: false, reason: "not_ready" };
  if (scope !== stage.scope) return { ok: false, reason: "composer_changed" };
  if (!Number.isFinite(now) || now < stage.plan.preparedAt ||
      now - stage.plan.preparedAt > INSTRUCTION_FILE_TTL_MS) {
    return { ok: false, reason: "expired" };
  }
  if (!samePlan(stage.plan, actualPlan)) return { ok: false, reason: "instructions_changed" };
  if (!Array.isArray(referenceIds) || !referenceIds.includes(stage.fileId)) {
    return { ok: false, reason: "attachment_missing" };
  }
  return { ok: true, reason: "" };
}

/** Reserve a verified stage for one actual send. A second send is not ready. */
export function beginInstructionFileSend(stage, evidence) {
  const result = checkInstructionFileDelivery(stage, evidence);
  return {
    ...result,
    stage: result.ok ? transition(stage, { phase: "sending" }) : stage,
  };
}

/** A host-confirmed send, not just a send button click, completes delivery. */
export function finishInstructionFileSend(stage, accepted) {
  if (stage?.phase !== "sending") return stage;
  return transition(stage, {
    phase: accepted === true ? "delivered" : "failed",
    plan: null,
    fileId: null,
  });
}

/** Fail/cancel never silently selects inline delivery or retains draft text. */
export function cancelInstructionFile(stage, failed = false) {
  if (!stage || ["delivered", "failed", "cancelled"].includes(stage.phase)) return stage;
  return transition(stage, {
    phase: failed ? "failed" : "cancelled",
    plan: null,
    fileId: null,
  });
}
