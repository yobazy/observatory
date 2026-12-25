// From Home to a file: its thread, with the file open in the preview there.
import { openThread } from "../miniBoardBridge";
import { openPreview } from "../preview";

export async function openArtifact(path: string, agent: string) {
  openThread(agent);
  await openPreview([path], agent);
}
