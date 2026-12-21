import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useBlocker, useParams } from "react-router-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircleUser } from "@fortawesome/free-solid-svg-icons/faCircleUser";
import { faLock } from "@fortawesome/free-solid-svg-icons/faLock";
import { faGear } from "@fortawesome/free-solid-svg-icons/faGear";
import { faSliders } from "@fortawesome/free-solid-svg-icons/faSliders";
import { faRotateRight } from "@fortawesome/free-solid-svg-icons/faRotateRight";
import { faKey } from "@fortawesome/free-solid-svg-icons/faKey";
import { useAccess } from "../access-context";
import { APP_VERSION_LABEL } from "../version";
import { ProfileSettingsSection } from "../components/profile-modal";
import { AppSettingsSection } from "../components/settings-modal";
import { StreamTokenManager } from "../components/stream-token-manager";
import { SubtitleProviderSettings } from "../components/subtitle-provider-settings";
import { ConfirmationDialog } from "../components/confirmation-dialog";
import "./settings.css";

const SECTIONS = {
  profile: { label: "Profile", icon: faCircleUser, group: "account", description: "Manage your account details and avatar." },
  security: { label: "Security", icon: faLock, group: "account", description: "Change your account password." },
  "bot-tokens": { label: "Bot Tokens", icon: faKey, group: "integrations", description: "Manage read-only stream access for your Discord bot and other integrations." },
  subtitles: { label: "Subtitles", icon: faKey, group: "integrations", description: "Connect your own subtitle provider key for films and anime." },
  preferences: { label: "Preferences", icon: faGear, group: "app", description: "Choose how Dogmedia behaves on this web browser." },
  equalizer: { label: "Audio EQ", icon: faSliders, group: "app", description: "Shape audio playback and save your equalizer to your account." },
};

export default function Settings() {
  const access = useAccess();
  const { section } = useParams();
  const [accountSection, setAccountSection] = useState(section === "security" ? "security" : "profile");
  const [appSection, setAppSection] = useState(section === "equalizer" ? "eq" : "options");
  const [profileDirty, setProfileDirty] = useState(false);
  const [eqDirty, setEqDirty] = useState(false);
  const [clearCacheRequested, setClearCacheRequested] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const allowUnloadRef = useRef(false);
  const active = SECTIONS[section];
  const dirty = profileDirty || eqDirty;

  useEffect(() => {
    if (section === "profile" || section === "security") setAccountSection(section);
    if (section === "preferences" || section === "equalizer") setAppSection(section === "equalizer" ? "eq" : "options");
  }, [section]);

  const blocker = useBlocker(({ nextLocation }) => dirty && !nextLocation.pathname.startsWith("/settings"));

  useEffect(() => {
    if (!dirty) return undefined;
    const warnOnUnload = (event) => { if (allowUnloadRef.current) return; event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warnOnUnload);
    return () => window.removeEventListener("beforeunload", warnOnUnload);
  }, [dirty]);

  if (!active) return <Navigate to="/settings/profile" replace />;

  const confirmClearCache = async () => {
    setClearCacheRequested(false);
    setClearingCache(true);
    try {
      if ("serviceWorker" in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((registration) => registration.unregister()));
      }
      if ("caches" in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((key) => window.caches.delete(key)));
      }
      const keepKeys = new Set(["pfs:session-token", "theme"]);
      for (const key of Object.keys(window.localStorage)) {
        if (!keepKeys.has(key)) window.localStorage.removeItem(key);
      }
      window.sessionStorage.clear();
      allowUnloadRef.current = true;
      window.location.reload();
    } finally {
      setClearingCache(false);
    }
  };

  const confirmation = blocker.state === "blocked"
    ? {
        title: "Leave Settings?",
        description: "Your unsaved profile or equalizer changes will be lost.",
        impact: "Save your changes before leaving if you want to keep them.",
        confirmLabel: "Leave Settings",
      }
    : clearCacheRequested
      ? {
          title: "Clear web app cache?",
          description: "Cached files and local preferences will be removed. Your login and theme choice will stay.",
          impact: "The page will reload after the cache is cleared.",
          confirmLabel: "Clear cache",
        }
      : null;

  return (
    <main className="settings-page">
      <header className="settings-page-header">
        <span className="settings-page-eyebrow">Dogmedia Web</span>
        <h1>Settings</h1>
        <p>Manage your account and the way Dogmedia works in this browser.</p>
      </header>

      <div className="settings-page-layout">
        <nav className="settings-page-nav" aria-label="Settings menu">
          <div className="settings-page-nav-group">
            <span className="settings-page-nav-heading">Account</span>
            {["profile", "security"].map((key) => <Link key={key} to={`/settings/${key}`} aria-current={section === key ? "page" : undefined} className={`settings-page-nav-link${section === key ? " settings-page-nav-link--active" : ""}`}><FontAwesomeIcon icon={SECTIONS[key].icon} /><span>{SECTIONS[key].label}</span></Link>)}
          </div>
          <div className="settings-page-nav-group settings-page-nav-group--single">
            <span className="settings-page-nav-heading">Integrations</span>
            <Link to="/settings/bot-tokens" aria-current={section === "bot-tokens" ? "page" : undefined} className={`settings-page-nav-link${section === "bot-tokens" ? " settings-page-nav-link--active" : ""}`}><FontAwesomeIcon icon={SECTIONS["bot-tokens"].icon} /><span>{SECTIONS["bot-tokens"].label}</span></Link>
            <Link to="/settings/subtitles" aria-current={section === "subtitles" ? "page" : undefined} className={`settings-page-nav-link${section === "subtitles" ? " settings-page-nav-link--active" : ""}`}><FontAwesomeIcon icon={SECTIONS.subtitles.icon} /><span>{SECTIONS.subtitles.label}</span></Link>
          </div>
          <div className="settings-page-nav-group">
            <span className="settings-page-nav-heading">App</span>
            {["preferences", "equalizer"].map((key) => <Link key={key} to={`/settings/${key}`} aria-current={section === key ? "page" : undefined} className={`settings-page-nav-link${section === key ? " settings-page-nav-link--active" : ""}`}><FontAwesomeIcon icon={SECTIONS[key].icon} /><span>{SECTIONS[key].label}</span></Link>)}
          </div>
        </nav>

        <div className="settings-page-main">
          <div className="settings-page-section-heading"><h2>{active.label}</h2><p>{active.description}</p></div>
          <section hidden={active.group !== "account"} className="settings-page-section" aria-label="Account settings">
            <ProfileSettingsSection section={accountSection} onDirtyChange={setProfileDirty} access={access} />
          </section>
          {section === "bot-tokens" && <section className="settings-page-section" aria-label="Bot stream tokens"><StreamTokenManager active /></section>}
          {section === "subtitles" && <section className="settings-page-section" aria-label="Subtitle provider"><SubtitleProviderSettings /></section>}
          <section hidden={active.group !== "app"} className="settings-page-section" aria-label="App settings">
            <AppSettingsSection section={appSection} onDirtyChange={setEqDirty} access={access} />
          </section>
          <footer className="settings-page-footer">
            <span>Dogmedia Web {APP_VERSION_LABEL}</span>
            <button type="button" onClick={() => setClearCacheRequested(true)} disabled={clearingCache}><FontAwesomeIcon icon={faRotateRight} spin={clearingCache} />{clearingCache ? "Clearing…" : "Clear cache"}</button>
          </footer>
        </div>
      </div>

      <ConfirmationDialog
        confirmation={confirmation}
        onCancel={() => { if (blocker.state === "blocked") blocker.reset(); else setClearCacheRequested(false); }}
        onConfirm={() => { if (blocker.state === "blocked") blocker.proceed(); else void confirmClearCache(); }}
      />
    </main>
  );
}
