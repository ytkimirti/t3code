// Fork: checkpoints are off by default (orchestration-v2/forkCheckpoints.ts); upstream's tests expect them on.
process.env.T3CODE_FORK_CHECKPOINTS = "on";
