// The grid each agent's PTY was last drawn for, by `hostId/agentId` (S78):
// the size the phone's own terminal gave it, else the desktop's default.
// Waking a thread attaches it at this size; the screen reader replays its
// output at it when the output doesn't say.
const sizes = new Map<string, { cols: number; rows: number }>();
export const DEFAULT_SIZE = { cols: 100, rows: 40 };

export const noteSize = (hostId: string, agentId: string, cols: number, rows: number) => sizes.set(`${hostId}/${agentId}`, { cols, rows });

/** The size this phone's terminal gave it, if it has. */
export const notedSize = (hostId: string, agentId: string) => sizes.get(`${hostId}/${agentId}`);

export const sizeFor = (hostId: string, agentId: string) => notedSize(hostId, agentId) ?? DEFAULT_SIZE;
