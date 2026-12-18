export async function sendWithDraftGuard(
  send: () => Promise<unknown>,
  getRevision: () => number,
  clearDraft: () => void,
): Promise<void> {
  const revision = getRevision();
  await send();
  if (getRevision() === revision) clearDraft();
}
