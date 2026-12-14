// A reply's hover parts on the phone (S103): the phone has no hover, so a
// long press on a reply's bubble shows its action row (Copy, Save as note,
// Point at this) under it, as a messaging app does. phone.tsx turns a hold
// into a contextmenu event; a reply that nothing else answered takes it. A
// tap anywhere else, or on one of the row's buttons once it has done its
// job, lets go.
import { useEffect } from "react";


function letGo(except?: Element) {
  for (const el of document.querySelectorAll(".rd-reply[data-held]")) if (el !== except) el.removeAttribute("data-held");
}

export function useHeldReply(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const hold = (e: MouseEvent) => {
      // A path, a picture or a link with a menu of its own keeps it.
      if (e.defaultPrevented) return;
      const reply = (e.target as Element | null)?.closest?.(".reader .rd-col > .rd-reply");
      if (!reply) return;
      e.preventDefault();
      letGo(reply);
      // An attribute, not a class: React rewrites the class as the reply lands.
      reply.setAttribute("data-held", "");
    };
    const tap = (e: MouseEvent) => {
      const target = e.target as Element | null;
      const reply = target?.closest?.(".rd-reply[data-held]");
      // Taps inside the held bubble's text leave it held; its buttons run, then let go.
      if (reply && !target?.closest(".rd-tools button")) return;
      setTimeout(() => letGo(), 0);
    };
    document.addEventListener("contextmenu", hold);
    document.addEventListener("click", tap);
    return () => {
      document.removeEventListener("contextmenu", hold);
      document.removeEventListener("click", tap);
      letGo();
    };
  }, [on]);
}
