// Over the assistant's reply box: the place it would have opened, when you'd
// moved on by then (S175, appMove.ts).
import "../appMove.css";
import { goPlace, usePlaceButton } from "../nebula/appMove";

export function PlaceButton() {
  const p = usePlaceButton();
  if (!p) return null;
  return (
    <button type="button" className="place-button" onClick={() => goPlace(p)} title={p.at ? `In ${p.at}` : undefined}>
      Open {p.name}
    </button>
  );
}
