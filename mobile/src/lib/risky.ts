// Whether a command does something you can't take back: one that does is
// shown whole before its Yes (AskPanel.tsx), never folded.
const RISKY = [
  /\brm\s+-\w*[rf]/i,
  /\bgit\s+push\b[^\n]*(\s-\w*f|--force)/i,
  /\bgit\s+(reset\s+--hard|clean\b|checkout\s+(--|\.)|restore\b)/i,
  /\bgit\s+branch\s+-\w*D/,
  /\b(drop|truncate)\s+(table|database|schema)\b/i,
  /\bdelete\s+from\b/i,
  /\bsudo\b/i,
  /\b(mkfs|shred)\b|\bdd\s+if=/i,
  /\bch(mod|own)\s+-\w*R/,
  /\b(curl|wget)\b[^\n]*\|\s*(sudo\s+)?(ba|z)?sh\b/i,
  /\bkill(all)?\s+-9|\bpkill\b/i,
];

export const risky = (command: string): boolean => RISKY.some((r) => r.test(command));
