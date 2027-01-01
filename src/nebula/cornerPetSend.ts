// Doing what the corner pet was told (S157, cornerPet.ts says where it
// goes): Quick entry's sends, with the agent and model asked for, and an
// idea's own place to run. Ideas run in one "Ideas" project in your projects
// folder, made the first time, so none of them needs a project picked.
import { invoke } from "@tauri-apps/api/core";
import { addProjectOn } from "./hubs";
import { createProjectOn, isFreeOn, projectAt, projectsFolderOn } from "./addProjectOps";
import { joinPath } from "./addSource";
import { isPreview } from "./client";
import type { StartWith } from "./quickEntryBridge";
import { IDEA_NOTE, type CodexModel, type PetRoute } from "./cornerPet";
import { sayToLead } from "./leadDeskActions";
import { assistantAgent, openAssistant, quickSend, startIn, topLeadAgent, waitsFor, type QuickApp } from "./quickEntryBridge";
import { ASSISTANT } from "./quickEntry";
import { getState, subscribe } from "./store";

export const IDEAS = "Ideas";

export interface PetResult {
  ok: boolean;
  note: string;
  /** The thread it started. */
  agentId?: string | null;
}

let models: Promise<CodexModel[]> | null = null;

/** The models Codex offers here, read once; none when it can't say. */
export function codexModels(): Promise<CodexModel[]> {
  models ??= isPreview()
    ? Promise.resolve([{ slug: "gpt-6.3-astra", efforts: ["low", "medium", "high", "xhigh"] }])
    : invoke<CodexModel[]>("codex_models").catch(() => []);
  return models;
}

const ready = (id: string) => !!getState().projects[id] && Object.values(getState().worktrees).some((w) => w.project_id === id && w.is_main);

/** Resolves once nebula has said `id` and its checkout exist. */
function arrived(id: string, ms = 8000): Promise<void> {
  if (ready(id)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = (go: () => void) => {
      stop();
      clearTimeout(timer);
      go();
    };
    const stop = subscribe(() => ready(id) && done(resolve));
    const timer = setTimeout(() => done(() => reject(new Error("the Ideas project didn't come up in time"))), ms);
  });
}

let making: Promise<string> | null = null;

async function makeIdeas(): Promise<string> {
  if (isPreview()) return Object.keys(getState().projects)[0];
  const { folder } = await projectsFolderOn(null);
  if (!folder) throw new Error("there's no projects folder to keep ideas in. Set one in Settings");
  const path = joinPath(folder, IDEAS);
  const known = projectAt(null, path, true);
  if (known) return known.id;
  const made = (await isFreeOn(null, path)) ? await createProjectOn(null, folder, IDEAS) : path;
  const id = await addProjectOn(null, made);
  await arrived(id);
  return id;
}

/** The project ideas run in, made the first time. One at a time, so two
 *  ideas sent together don't both make it. */
function ideasProject(): Promise<string> {
  making ??= makeIdeas().finally(() => (making = null));
  return making;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Your picks on an answer, to the thread that gave it, whoever answers now. */
export async function answerThread(agentId: string, words: string): Promise<PetResult> {
  const agent = getState().agents[agentId];
  if (!agent || agent.archived) return { ok: false, note: "The thread that asked has stopped, so it can't be answered here." };
  try {
    await sayToLead(agent, words);
    return { ok: true, note: "" };
  } catch (e) {
    return { ok: false, note: `Couldn't send it: ${errText(e)}` };
  }
}

export async function petSend<C>(route: PetRoute, said: string, launch: StartWith["launch"], app: QuickApp<C>): Promise<PetResult> {
  const quick = (over: Partial<Parameters<typeof quickSend>[0]>) => quickSend({ id: "", text: said, target: ASSISTANT, open: false, ...over }, app);
  try {
    switch (route.to) {
      case "nothing":
        return { ok: false, note: "" };
      case "nobody":
        return { ok: false, note: route.line };
      case "open": {
        const to = route.who === "lead" ? topLeadAgent() : assistantAgent()?.agent;
        if (!to) return { ok: false, note: "It isn't running." };
        openAssistant(to.id);
        return { ok: true, note: "" };
      }
      case "palette":
        app.openPalette(said);
        return { ok: true, note: "" };
      case "do":
        return await quick({ do: route.action });
      case "assistant":
        return await quick({ exact: true });
      case "away":
        return { ok: false, note: `${route.machine} can't be reached, so the assistant can't answer. Try again when it's back.` };
      case "lead": {
        const lead = topLeadAgent();
        if (!lead) return { ok: false, note: "The top lead isn't running. Start it in Settings › Leads." };
        const how = await sayToLead(lead, route.text);
        return { ok: true, note: how === "queued" ? waitsFor("The top lead", lead) : "Sent to the top lead." };
      }
      case "projectLead": {
        const lead = getState().agents[route.agentId];
        if (!lead || lead.archived) return { ok: false, note: `${route.name}'s lead isn't running.` };
        if (route.open) {
          openAssistant(lead.id);
          return { ok: true, note: "" };
        }
        const how = await sayToLead(lead, route.text);
        return { ok: true, agentId: lead.id, note: how === "queued" ? waitsFor(`${route.name}'s lead`, lead) : `Sent to ${route.name}'s lead. It answers in its chat.` };
      }
      case "project":
        return { ok: true, ...(await startIn(route.id, route.text, { launch })) };
      case "idea": {
        const { agentId } = await startIn(await ideasProject(), `${route.text}\n\n${IDEA_NOTE}`, { launch, inMain: true });
        return { ok: true, agentId, note: "Started a new idea. I'll tell you when there's something to read." };
      }
    }
  } catch (e) {
    return { ok: false, note: `Couldn't start it: ${errText(e)}` };
  }
}
