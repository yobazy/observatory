import { useMemo } from "react";
import { chatThread, useChatLead, useLeadCalls, useLeadReply } from "../nebula/leadCalls";
import { QUIET, type LeadEntry } from "../nebula/leadChat";
import { asksLine, chatPreview } from "../nebula/projectChat";
import { useAppState } from "../nebula/store";
import { isConnecting, notHere } from "../nebula/reach";
import { LeadAvatar, tintVars } from "./LeadAvatar";
import { leadClick } from "./leadClick";
import { LeadDesk } from "./LeadDesk";
import { LeadTalk } from "./LeadTalk";

// Chat with a lead (S29). A project's lead opens as its desk (LeadDesk.tsx);
// the top lead, over every project, and the assistant are a chat
// (LeadTalk.tsx). Here are the row and the face that open one.

/** The tint a lead's row and chat are drawn in, as the `--t` they read. */
const tintStyle = (lead: LeadEntry) => tintVars(lead.pet);

/** A chat's row at the top of the projects list: "All projects" for the top
 *  lead, and the assistant's under it. */
export function ChatRow({ lead }: { lead: LeadEntry }) {
  const reply = useLeadReply(lead.agentId);
  const mine = useMemo(() => [lead], [lead]);
  const call = useLeadCalls(mine)[lead.agentId] ?? QUIET;
  const on = useChatLead()?.agentId === lead.agentId;
  // Stuck on a prompt only its terminal can answer.
  const prompt = useAppState().agents[lead.agentId]?.status === "needs_feedback";
  const link = useAppState().hubs[lead.machine ?? ""]?.state;
  const away = !!lead.machine && link !== "connected";
  const stopped = useAppState().agents[lead.agentId]?.status === "terminated";
  const top = lead.projectId === null;
  const name = top ? lead.name : `Chat with ${lead.name}`;
  const why = prompt ? "Waiting on a prompt in its terminal" : call.why === "ask" ? `${call.count === 1 ? "A question" : `${call.count} questions`} for you` : call.why === "unread" ? "An unread reply" : null;
  return (
    <button
      type="button"
      className={`chat-row${top ? " is-top" : ""}${(call.calling && !call.seen) || prompt ? " is-calling" : ""}${(away ? !isConnecting(link && { state: link }) : stopped) ? " is-down" : ""}${on ? " is-on" : ""}`}
      style={tintStyle(lead)}
      onClick={(e) => leadClick(e, lead.agentId)}
      aria-current={on ? "page" : undefined}
      title={`${name}: ${lead.assistant ? `answers quick questions and starts tasks${lead.where ? `, from ${lead.where}` : ""}` : top ? "the top lead, over every project" : `${lead.name}'s lead`}${lead.model ? ` (${lead.model})` : ""}.${why ? ` ${why}.` : ""}`}
    >
      <LeadAvatar pet={lead.pet} size={32} className="chat-row-pet" />
      <span className="chat-row-txt">
        <span className="chat-row-name">{name}</span>
        <span className="chat-row-sub">{away ? notHere(lead.where ?? "", { state: link ?? "unreachable" }) : prompt ? "Waiting on a prompt from you" : stopped ? "Stopped. Open it to restart it" : asksLine(reply) || chatPreview(reply?.text) || (lead.assistant ? "Ask what's waiting on you" : top ? "Ask about any project" : `Ask ${lead.name}, or give it a task`)}</span>
      </span>
      {prompt ? (
        <span className="chat-badge is-prompt" aria-label={why ?? undefined}>
          !
        </span>
      ) : (
        call.calling && (
          <span className="chat-badge" aria-label={why ?? undefined}>
            {call.count}
          </span>
        )
      )}
    </button>
  );
}

/** A project's lead as its face (S30) in the project's header, with a dot when it has
 *  something for you (a new reply, an open ask, or a prompt only its
 *  terminal can answer). A click opens its chat, as ⌘L does. */
export function LeadPetButton({ lead }: { lead: LeadEntry }) {
  const mine = useMemo(() => [lead], [lead]);
  const call = useLeadCalls(mine)[lead.agentId] ?? QUIET;
  const on = useChatLead()?.agentId === lead.agentId;
  const prompt = useAppState().agents[lead.agentId]?.status === "needs_feedback";
  const why = prompt ? "Waiting on a prompt in its terminal" : call.why === "ask" ? `${call.count === 1 ? "A question" : `${call.count} questions`} for you` : call.why === "unread" ? "An unread reply" : null;
  const label = `Chat with ${lead.where ? lead.title : lead.name}${why ? `: ${why.toLowerCase()}` : ""}`;
  return (
    <button
      type="button"
      className={`lead-pet-btn${(call.calling && !call.seen) || prompt ? " is-calling" : ""}${on ? " is-on" : ""}`}
      style={tintStyle(lead)}
      onClick={(e) => leadClick(e, lead.agentId)}
      aria-label={label}
      aria-pressed={on}
      title={`${label} (⌘L)${lead.model ? `\nThe project's lead, on ${lead.model}.` : ""}`}
    >
      <LeadAvatar pet={lead.pet} size={26} />
      {(call.calling || prompt) && <span className={`lead-pet-dot${prompt ? " is-prompt" : ""}`} aria-hidden />}
    </button>
  );
}

/** A lead, in place of the terminal column's thread: a project's as its
 *  desk (S149), the top lead as a chat. */
export function ProjectChat({ lead }: { lead: LeadEntry }) {
  const state = useAppState();
  const agent = state.agents[lead.agentId];
  if (!agent) return null;
  return lead.projectId === null ? <LeadTalk key={chatThread(agent)} lead={lead} agent={agent} /> : <LeadDesk key={agent.id} lead={lead} agent={agent} />;
}
