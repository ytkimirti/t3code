/** Fork: composers that take right Command (F18) themselves, ahead of upstream dictation. */
export const forkVoiceOwners = new Set<(view: Window) => boolean>();

export function forkVoiceNoteTakes(view: Window) {
  for (const takes of forkVoiceOwners) if (takes(view)) return true;
  return false;
}
