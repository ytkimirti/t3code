/**
 * Fork: Git checkpoints (the diff panel and rewind) are off unless `T3CODE_FORK_CHECKPOINTS=on`.
 * A thread then treats checkpoints the way a side chat does: no baseline before a turn, a
 * missing checkpoint after it, and no snapshots of the project's tracked repositories. Projects
 * that track dozens of repositories otherwise wait up to 5 s on those snapshots before a turn.
 */
export const forkCheckpointsEnabled = (env: NodeJS.ProcessEnv = process.env): boolean =>
  env.T3CODE_FORK_CHECKPOINTS?.trim().toLowerCase() === "on";
