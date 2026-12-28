// Projects (S69, S75): every project across the paired machines with its
// threads from each (components/ProjectList.tsx), under the usage line
// and the leads of every project (components/HomeTop.tsx). The last tab.
import { ProjectList } from "@/components/ProjectList";
import { ProjectsTop } from "@/components/HomeTop";
import { asTab } from "@/lib/tabs";

export default asTab("projects", Projects);

function Projects() {
  return <ProjectList title="Projects" head={<ProjectsTop />} />;
}
