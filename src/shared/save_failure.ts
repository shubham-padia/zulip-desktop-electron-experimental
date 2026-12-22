// Why the last change that a person made could not be saved.
export type SaveFailure =
    // For example, the disk is full.
    {reason: "failed"} | {reason: "not_allowed"; folder: string};
