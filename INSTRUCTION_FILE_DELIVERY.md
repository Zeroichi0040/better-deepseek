# Native instruction-file delivery (work in progress)

This branch is preparatory. The existing opt-in manual experiment remains unchanged;
the automatic delivery setting is deliberately not exposed yet.

## Implemented

- `planHiddenPrefix` separates instruction text from injection effects; committing a
  plan is single-use. The legacy inline wrapper continues to commit synchronously.
- `preparePayloadInstructions` uses the same turn/scheduling logic as mutation,
  without changing the input, consuming one-shot context, or advancing counters.
  Its `preparedAt` timestamp must be reused when revalidating a staged file.
- Message text rewrites preserve non-text parts such as attachments.
- `instruction-file-transaction.js` defines a conservative, adapter-independent
  lifecycle. Only the exact native file ID, current plan, composer, and native
  request references can authorize delivery. A missing/failed upload must not be
  treated as successful. The controller does not perform a network request or
  alter attachment references.

## Live adapter verification required

DeepSeek Chat's native attachment API is not the same as its documented public
Files API. The repository and the previous experiment do not establish the exact
native attachment identity, readiness, and outgoing-message reference contract.

Verify in a regular authorized session using an innocuous short TXT and a normal
chat message. Record only the shape of the native attachment chip during upload
and after readiness, the successful upload response's attachment metadata field
names, and the outgoing message's attachment-reference field names. If sharing
a sample, redact cookies, tokens, account/session IDs, user content and other
private values; replace the file ID with the same placeholder in both samples.
Do not export an unredacted HAR.

The adapter should rely on the host's normal upload flow and respect all upload
limits and disabled states. No hidden upload endpoints, invented reference
fields, changes to telemetry, or alternate submission paths are part of this plan.

## Remaining work

1. Bind the verified host adapter to the composer lifecycle, including explicit
   retry/removal and cancellation, both manual and automatic submissions.
2. Add a persistent opt-in file delivery preference only after the adapter works.
3. Record accepted file delivery with conversation/turn identity and reconcile
   history-dependent instruction scheduling; preserve inline-only protocols.
4. Exercise quoted context, skills, memories, projects, queues, editing, file
   coexistence, failure paths, and browser/Android compatibility.
5. Run the repository CI suites and live native attachment QA before considering
   the feature complete or merging the branch.
