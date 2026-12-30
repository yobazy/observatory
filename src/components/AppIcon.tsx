/** The logo of the app a connector uses, else its first letter. */
const LOGOS = import.meta.glob<string>("../vendor/app-icons/*.svg", { eager: true, query: "?url", import: "default" });

export function AppIcon({ app }: { app: string }) {
  const logo = LOGOS[`../vendor/app-icons/${app.toLowerCase().replace(/[^a-z\d]/g, "")}.svg`];
  return (
    <span className={`ask-card-app${logo ? " has-logo" : ""}`} aria-hidden>
      {logo ? <img src={logo} alt="" /> : app.charAt(0)}
    </span>
  );
}
