// Keep this formatter shared by the confirmation dialog and Runtime.
export const HANDOFF_REPLY_LIMIT = 12000;
export const HANDOFF_EVIDENCE_LIMIT = 4000;

export function handoffPacket(request: string, reply: string, instruction: string, evidence = '') {
  const truncated = reply.length > HANDOFF_REPLY_LIMIT;
  let excerpt = reply.slice(-HANDOFF_REPLY_LIMIT);
  // The UTF-16 boundary can land on the low surrogate of an emoji.
  if (truncated && /^[\uDC00-\uDFFF]/.test(excerpt)) excerpt = excerpt.slice(1);
  const note = truncated ? '（仅包含上一条回复的末尾，前文已省略）\n' : '';
  const evidenceSection = evidence.trim() ? `\n\n用户确认的关键证据：\n${evidence.trim()}` : '';
  return {
    truncated,
    text: `原始任务：\n${request}\n\n上一位队友的结果：\n${note}${excerpt}\n\n用户确认的交接任务：\n${instruction.trim()}${evidenceSection}`,
  };
}
