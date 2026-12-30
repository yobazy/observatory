// Small illustrations, not screenshots. No site is contacted and no file
// is read to draw the desk. The caption always gives the real name.
import type { WorkspaceItem } from "../nebula/workspaceItems";

function subject(title: string, item?: WorkspaceItem) {
  if (item?.kind === "site") return "web";
  if (/\b(phone|android|ios|mobile|iphone|ipad)\b/i.test(title)) return "phone";
  if (/\b(video|film|movie|teaser|reel|animation|storyboard|mp4|mov)\b/i.test(title)) return "film";
  if (/\b(website|landing|page|homepage|browser|site|web|html|seo|url|layout|css|hero)\b/i.test(title)) return "web";
  if (/\b(album|music|mix|song|vinyl|audio|sound|mp3|wav)\b/i.test(title)) return "record";
  if (/\b(cover|design|poster|mockups?|images?|logo|icon|art|photos?|png|jpg|webp|svg)\b/i.test(title)) return "photo";
  if (/\b(steps|plan|checklist|tasks?|review|audit|qa|tests?|release|check)\b/i.test(title)) return "plan";
  if (item || /\b(copy|notes?|proposal|paper|doc|docs|write|draft|summary|readme|report|invoice|pricing|email)\b/i.test(title)) return "paper";
  if (/\b(search|look|find|research|explore|compare)\b/i.test(title)) return "lens";
  if (/\b(cart|shop|store|checkout|basket)\b/i.test(title)) return "shop";
  if (/\b(sync|refresh|reload)\b/i.test(title)) return "sync";
  return "code";
}

const ink = "#263049", paper = "#f9ebd3";
const colors = ["#f89a69", "#8ccdc2", "#ebb866", "#c2aaf2", "#93c4ee"];
function Landscape({ color }: { color: string }) {
  return <>
    <path fill={color} d="M0 0h100v75H0z" />
    <circle cx="62" cy="32" r="20" fill="#ffedb8"/>
    <path fill="#ac6260" d="M0 47 28 23 71 54 100 32V75H0Z"/>
    <path fill="#644664" d="M0 42 49 61 79 40 100 47V75H0Z"/>
    <path fill={ink} d="M0 49 38 62 100 51V75H0Z"/>
    <path stroke="#ffc681" strokeWidth="1.4" d="M43 63h33m-37 3h27m-18 3h21m-12 3h6"/>
  </>;
}

export function FluidArt({ name, item }: { name: string; item?: WorkspaceItem }) {
  const kind = subject(name, item);
  const seed = Array.from(name).reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 0);
  const color = colors[seed % colors.length];
  const sky = <Landscape color={color} />;
  return (
    <svg className="fluid-art" viewBox="0 0 180 124" aria-hidden="true" fill="none">
      <g transform={`rotate(${seed % 2 ? -7 : 6} 90 62)`}>
        {kind === "record" && <>
          <circle cx="118" cy="62" r="52" fill="#171728"/>
          {[29,34,39,44,49].map((r) => <circle key={r} cx="118" cy="62" r={r} stroke="#404055"/>)}
          <circle cx="118" cy="62" r="19" fill={color}/><circle cx="118" cy="62" r="4" fill={ink}/>
          <g transform="translate(10 10)"><path fill={ink} d="M0 0h103v104H0z"/><g transform="scale(1.03 1.32)">{sky}</g></g>
        </>}
        {kind === "film" && <>
          <rect x="7" y="23" width="166" height="78" fill="#182032" rx="3"/>
          <path stroke={paper} strokeWidth="4" strokeDasharray="5 4" d="M12 30h155M12 94h155"/>
          {[0,1,2].map((i) => <g key={i} transform={`translate(${12 + i * 54} 37) scale(.49 .66)`}><Landscape color={colors[(seed + i) % 5]} /></g>)}
          <path fill="white" d="M84 51v21l17-11z"/>
        </>}
        {kind === "phone" && <>
          <rect x="58" y="3" width="64" height="118" rx="12" fill={ink} stroke="#77839d" strokeWidth="2"/>
          <g transform="translate(63 19) scale(.54 .78)">{sky}</g>
          <path stroke={paper} strokeWidth="3" d="M68 86h40M68 93h26M82 11h16"/>
          <rect x="70" y="101" width="40" height="10" rx="5" fill={color}/>
        </>}
        {kind === "photo" && <>
          <g transform="rotate(17 88 80)"><rect x="45" y="8" width="107" height="104" fill={color}/></g>
          <rect x="24" y="10" width="112" height="106" fill={paper}/>
          <g transform="translate(30 16)">{sky}</g>
          <path stroke={ink} strokeWidth="2" d="M33 104h35"/>
        </>}
        {(kind === "web" || kind === "code") && <>
          <rect x="16" y="14" width="148" height="96" rx="7" fill={kind === "web" ? paper : ink} stroke="#818797" strokeWidth="1.25"/>
          {[0,1,2].map((i) => <circle key={i} cx={27 + i * 8} cy="23" r="2.3" fill={["#e58169","#e5bc67","#64b692"][i]}/>)}
          {kind === "web" ? <g transform="translate(16 32) scale(1.48 .96)">{sky}</g> : <>
            <path d="m31 40 7 6-7 6m14 0h10" stroke={color} strokeWidth="3" />
            {[0,1,2,3].map((i) => <path key={i} stroke={[paper,color,"#91abcc",color][i]} strokeWidth="4"
              d={`M${i === 1 || i === 2 ? 46 : 31} ${64 + i * 10}h${26 + ((seed >> (i * 3)) & 63)}`}/>)}
            <text x="145" y="52" fontSize="15" textAnchor="end" fill={paper} fontFamily="monospace">{name.split(/\s+/)[0].length <= 8 ? name.split(/\s+/)[0] : "{…}"}</text>
          </>}
        </>}
        {(kind === "paper" || kind === "plan") && <>
          <rect x="49" y="13" width="85" height="102" fill={color} transform="rotate(15 90 60)"/>
          <path fill={paper} d="M41 8h70l18 18v90H41z"/><path fill="#d1c0a8" d="M111 8v18h18Z"/>
          <path stroke={ink} strokeWidth="5" d="M52 32h44"/>
          {[0,1,2,3].map((i) => <g key={i} transform={`translate(53 ${49 + i * 15})`}>
            {kind === "plan" && <path d="m0 0 3 3 6-8" stroke="#397568" strokeWidth="2.5" />}
            <path d={`M${kind === "plan" ? 16 : 0} 0H${i % 2 ? 45 : 63}`} stroke="#84776d" strokeWidth="2.4"/>
          </g>)}
        </>}
        {kind === "shop" && <>
          <path fill={color} d="M41 31h89l10 81H32Z"/>
          <path fill={ink} opacity=".3" d="M125 31h10l15 81h-27l8-10Z"/>
          <path d="M67 46V28a18 18 0 0 1 36 0v18" stroke={paper} strokeWidth="5" strokeLinecap="round"/>
          <path d="M62 80q23 28 46 0" stroke={ink} strokeWidth="4" strokeLinecap="round"/>
          <path d="M71 66v4m28-4v4" stroke={ink} strokeWidth="5" strokeLinecap="round"/>
        </>}
        {kind === "sync" && <>
          <g strokeLinecap="round" strokeLinejoin="round">
            <path stroke={ink} strokeWidth="13" d="M49 53a41 41 0 1 1 82 18 41 41 0 1 1-82-18"/>
            <path stroke={color} strokeWidth="10" d="M49 52a42 42 0 0 1 78-11m-23-6 24 9 3-25"/>
            <path stroke={paper} strokeWidth="10" d="M131 72a42 42 0 0 1-78 11m23 6-24-9-3 25"/>
          </g>
        </>}
        {kind === "lens" && <>
          <path d="m100 79 41 28" stroke={ink} strokeWidth="15" strokeLinecap="round"/>
          <circle cx="75" cy="54" r="41" fill={ink} stroke={color} strokeWidth="8"/>
          <path stroke={paper} strokeWidth="4" strokeLinecap="round" d="M51 49a25 25 0 0 1 23-20"/>
          <path fill={color} d="m83 35 3 13 12 4-12 3-3 15-4-15-11-3 11-4Z"/>
        </>}
      </g>
    </svg>
  );
}
