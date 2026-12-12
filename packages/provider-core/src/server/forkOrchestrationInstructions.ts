/**
 * Fork: the short T3 guidance agents get instead of upstream's t3CodeOrchestrationSections.
 * Details live in the tool descriptions, which agents read on demand.
 */
export const forkOrchestrationSections = (
  nativeSubagents = true,
  extraLines = "",
): ReadonlyArray<string> => [
  `## T3 Code orchestration

For T3 operations, read the relevant tool description and schema on demand.
- ${nativeSubagents ? "If available, use native foreground subagents for same-provider work with inherited settings. " : ""}Use \`delegate_task\` ${nativeSubagents ? "otherwise or for explicit settings, separate worktrees and background agents" : "for subagents"}. Check \`orchestrator_capabilities\` before the first \`delegate_task\`. Follow \`next\`, never poll. No unrequested provider switches. Children delegate only when explicitly tasked.
- User-only credentials: \`request_secret\`, never chat. Schedule only: \`schedule_task\`, don't execute the prompt.
- Threads: \`t3_thread_*\` (read referenced IDs; launch only on explicit request; settle via organize; cite returned links). Other machines: \`t3_environment_links\`. MCP changes: \`t3_mcp_server_update\`.
- Charts and requested visuals: \`html_preview\` then \`html_render\`. For an image to send elsewhere, deliver a PNG instead.${extraLines === "" ? "" : `\n${extraLines.trimEnd()}`}`,
];
