// "Pair a phone" in Settings › Machines › This Mac (S74), as Orca's
// MobilePairingQrSection: a QR code of the `observatory://pair?host=…&code=…`
// link from this Mac's server (`POST /pair/offer`, S55), the code in big
// letters, and the 10 minutes it lasts counting down. The iPhone's Camera
// opens the link straight in the app's Pair screen.
import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { countdown, OFFER_SECS, pairedWith, type PairedDevice } from "../nebula/phoneServe";
import { encodeQr, qrPath } from "../nebula/qr";
import { Setting } from "./SettingsKit";

interface Offer {
  code: string;
  host: string | null;
  link: string | null;
  /** Unix seconds. */
  expires: number;
}

function QrCode({ text }: { text: string }) {
  const svg = useMemo(() => {
    try {
      const qr = encodeQr(text);
      return { size: qr.size + 8, d: qrPath(qr) };
    } catch {
      return null;
    }
  }, [text]);
  if (!svg) return <p className="pair-error">The link is too long for a QR code; type the code instead.</p>;
  return (
    <svg className="pair-qr" viewBox={`0 0 ${svg.size} ${svg.size}`} shapeRendering="crispEdges" role="img" aria-label="QR code of the pairing link">
      <rect width={svg.size} height={svg.size} fill="#fff" />
      <path d={svg.d} fill="#000" />
    </svg>
  );
}

export function PairPhone({ host, devices }: { host: string; devices: PairedDevice[] | null }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const left = offer ? countdown(offer.expires, now) : null;
  // A phone paired since this code was made: it's used up.
  const paired = offer ? pairedWith(devices ?? [], offer.expires - OFFER_SECS) : null;
  useEffect(() => {
    if (!offer) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [offer]);
  const make = async () => {
    setBusy(true);
    setError(null);
    try {
      setOffer(await invoke<Offer>("phone_pair_offer"));
      setNow(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Setting id="pair-phone" stack>
      <div className="setting-text">
        <span className="setting-label">Pair a phone</span>
        <span className="setting-hint">
          Scan the code with the iPhone&apos;s Camera: it opens Observatory&apos;s Pair screen with this Mac filled in. Or type {host} and the code there.
          A code works once, for 10 minutes.
        </span>
      </div>
      {offer?.link && left && !paired ? (
        <div className="pair-offer">
          <QrCode text={offer.link} />
          <div className="pair-offer-text">
            <span className="pair-big-code" aria-label="Pairing code">
              {offer.code}
            </span>
            <span className="pair-left">Expires in {left}</span>
            <span className="pair-host">{offer.host}</span>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void make()}>
              New code
            </button>
          </div>
        </div>
      ) : (
        <div className="pair-offer-empty">
          {paired ? (
            <span className="pair-left is-done">Paired with {paired.name}.</span>
          ) : (
            offer && <span className="pair-left">That code expired.</span>
          )}
          <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void make()}>
            {busy ? "Making a code…" : paired ? "Pair another phone" : offer ? "New code" : "Show a pairing code"}
          </button>
        </div>
      )}
      {error && <p className="pair-error">{error}</p>}
    </Setting>
  );
}
