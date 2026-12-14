// The Read view's times and turn lines: a message's time on hover, the
// divider that says when where time has passed (S101), and a finished
// turn's "Worked for 2m 10s".
import { fullTime, messageTime } from "../nebula/readerTurns";

/** When a message was sent, the whole date on hover.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/messages/rows/NativeChatMessageTimestamp.tsx */
export function Stamp({ at, className = "rd-time" }: { at: number; className?: string }) {
  if (!at) return null;
  return (
    <time className={className} dateTime={new Date(at * 1000).toISOString()} title={fullTime(at)}>
      {messageTime(at)}
    </time>
  );
}

/** A small centred line, "Yesterday 10:28 PM", before a message sent after
 *  a pause (chatTime.ts). */
export function TimeDivider({ label }: { label: string }) {
  return (
    <p className="rd-divider" role="separator">
      {label}
    </p>
  );
}

/** A finished turn's line under its prompt, "Worked for 2m 10s": it opens
 *  and folds the turn's work.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/conversation/turns/NativeChatWorkingStatus.tsx */
export function WorkedFor({ line, open, onToggle }: { line: string; open: boolean; onToggle: (open: boolean) => void }) {
  return (
    <button className={`rd-worked${open ? " is-open" : ""}`} aria-expanded={open} onClick={() => onToggle(!open)}>
      {line}
    </button>
  );
}
