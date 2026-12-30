import airtable from "../vendor/app-icons/airtable.svg";
import asana from "../vendor/app-icons/asana.svg";
import clickup from "../vendor/app-icons/clickup.svg";
import cloudflare from "../vendor/app-icons/cloudflare.svg";
import discord from "../vendor/app-icons/discord.svg";
import dropbox from "../vendor/app-icons/dropbox.svg";
import excalidraw from "../vendor/app-icons/excalidraw.svg";
import figma from "../vendor/app-icons/figma.svg";
import github from "../vendor/app-icons/github.svg";
import gitlab from "../vendor/app-icons/gitlab.svg";
import gmail from "../vendor/app-icons/gmail.svg";
import googlecalendar from "../vendor/app-icons/googlecalendar.svg";
import googledocs from "../vendor/app-icons/googledocs.svg";
import googledrive from "../vendor/app-icons/googledrive.svg";
import googlesheets from "../vendor/app-icons/googlesheets.svg";
import googleslides from "../vendor/app-icons/googleslides.svg";
import hubspot from "../vendor/app-icons/hubspot.svg";
import intercom from "../vendor/app-icons/intercom.svg";
import jira from "../vendor/app-icons/jira.svg";
import linear from "../vendor/app-icons/linear.svg";
import n8n from "../vendor/app-icons/n8n.svg";
import notion from "../vendor/app-icons/notion.svg";
import obsidian from "../vendor/app-icons/obsidian.svg";
import posthog from "../vendor/app-icons/posthog.svg";
import sentry from "../vendor/app-icons/sentry.svg";
import spotify from "../vendor/app-icons/spotify.svg";
import stripe from "../vendor/app-icons/stripe.svg";
import supabase from "../vendor/app-icons/supabase.svg";
import telegram from "../vendor/app-icons/telegram.svg";
import todoist from "../vendor/app-icons/todoist.svg";
import trello from "../vendor/app-icons/trello.svg";
import vercel from "../vendor/app-icons/vercel.svg";
import whatsapp from "../vendor/app-icons/whatsapp.svg";
import youtube from "../vendor/app-icons/youtube.svg";
import zoom from "../vendor/app-icons/zoom.svg";

const LOGOS: Record<string, string> = {
  airtable,
  asana,
  clickup,
  cloudflare,
  discord,
  dropbox,
  excalidraw,
  figma,
  github,
  gitlab,
  gmail,
  googlecalendar,
  googledocs,
  googledrive,
  googlesheets,
  googleslides,
  hubspot,
  intercom,
  jira,
  linear,
  n8n,
  notion,
  obsidian,
  posthog,
  sentry,
  spotify,
  stripe,
  supabase,
  telegram,
  todoist,
  trello,
  vercel,
  whatsapp,
  youtube,
  zoom,
};

/** The logo of the app a connector uses, else its first letter. */
export function AppIcon({ app }: { app: string }) {
  const name = app.toLowerCase().replace(/[^a-z\d]/g, "");
  const logo = Object.hasOwn(LOGOS, name) ? LOGOS[name] : null;
  return (
    <span className={`ask-card-app${logo ? " has-logo" : ""}`} aria-hidden>
      {logo ? <img src={logo} alt="" /> : app.charAt(0)}
    </span>
  );
}
