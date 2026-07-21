# Codex Build Plan — material core work before submission

Use this as the first Codex task after opening the repository. The goal is to make Codex responsible for meaningful core implementation, not superficial README/UI changes.

## Suggested Codex prompt

```text
You are the primary engineer taking ownership of CutPilot AI for OpenAI Build Week.
Inspect the entire repository, run the tests, run the app, and materially improve the core product.

Implement these changes end-to-end:

1. Refactor the editor state into a proper operation-based EDL engine with typed operations:
   add_clip, remove_clip, trim_clip, move_clip, set_transition, set_text.
2. Change chat-to-edit so GPT-5.6 returns validated operations rather than regenerating the full timeline.
3. Add undo/redo using the operation history.
4. Add at least 10 unit tests around EDL operations and invalid model output.
5. Add a visual “AI decisions” panel showing why every selected clip was used or skipped.
6. Improve the browser renderer so fade transitions are actually composited in the exported video.
7. Add error handling for unsupported codecs, zero-duration media, and interrupted rendering.
8. Run the full test suite and manually verify the golden demo.
9. Update README architecture to reflect the final implementation.

Do not merely explain changes. Implement, run, test, and fix them.
```

After Codex has genuinely built the majority of the core functionality required by the challenge, obtain the required `/feedback` session ID from that actual Codex session and use that session ID in the submission.
