"use client";

import { FirebaseError } from "firebase/app";
import { createUserWithEmailAndPassword, onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, updateProfile } from "firebase/auth";
import { ArrowLeft, BookOpen, Eye, EyeOff, LockKeyhole, Mail, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { auth } from "@/lib/firebase";
import { clearGuestWorkspace, startGuestWorkspace } from "@/lib/guest-workspace";
import "./sign-in.css";

type Mode = "login" | "signup" | "reset";

const forms = {
  login: { title: "Sign in", subtitle: "Open your notes, tasks, and calendar.", submit: "Sign in" },
  signup: { title: "Create an account", subtitle: "Save and sync your workspace across devices.", submit: "Create account" },
  reset: { title: "Reset your password", subtitle: "Enter your email to receive a reset link.", submit: "Send reset link" },
};

const pendingProfileKey = "nexnote:pending-profile";

function hasPendingProfile(uid: string) {
  try {
    return sessionStorage.getItem(pendingProfileKey) === uid;
  } catch {
    return false;
  }
}

function rememberPendingProfile(uid: string | null) {
  try {
    if (uid) sessionStorage.setItem(pendingProfileKey, uid);
    else sessionStorage.removeItem(pendingProfileKey);
  } catch {
    // The current signup form can still retry the profile write.
  }
}

function authError(error: unknown, mode: Mode) {
  const code = error instanceof FirebaseError ? error.code : "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/user-not-found":
    case "auth/wrong-password":
      return "Check your email and password and try again.";
    case "auth/email-already-in-use":
      return "That email already has an account. Sign in or reset your password.";
    case "auth/invalid-email":
      return "Enter a valid email address.";
    case "auth/weak-password":
    case "auth/password-does-not-meet-requirements":
      return "Choose a stronger password and try again.";
    case "auth/too-many-requests":
      return "Too many attempts. Wait a few minutes and try again.";
    case "auth/network-request-failed":
      return "Check your connection and try again.";
    case "auth/operation-not-allowed":
      return "Email and password sign-in is unavailable for this workspace.";
    default:
      return mode === "reset" ? "Could not send the reset link. Try again." : "Could not open your account. Try again.";
  }
}

function EntryBackground() {
  return (
    <div className="entry-world" aria-hidden="true">
      <span className="entry-lamplight" />
      <span className="entry-desk" />
      <span className="entry-slip entry-slip-back"><i /></span>
      <span className="entry-slip entry-slip-front"><i /></span>
      <span className="entry-pen"><i /><i /><i /></span>
    </div>
  );
}

export default function SignInPage() {
  const router = useRouter();
  const registering = useRef(false);
  const [mode, setMode] = useState<Mode>("login");
  const [displayName, setDisplayName] = useState("");
  const [profilePending, setProfilePending] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [checking, setChecking] = useState(Boolean(auth));
  const [pending, setPending] = useState(false);
  const [entering, setEntering] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const content = forms[mode];
  const busy = checking || pending || entering;

  useEffect(() => {
    if (!auth) return;
    return onAuthStateChanged(auth, (user) => {
      if (registering.current) return;
      if (!user) {
        setProfilePending(false);
        setChecking(false);
        return;
      }
      if (!user.displayName && hasPendingProfile(user.uid)) {
        setEmail(user.email ?? "");
        setMode("signup");
        setProfilePending(true);
        setChecking(false);
        return;
      }
      clearGuestWorkspace();
      setEntering(true);
      router.replace("/workspace");
    }, () => setChecking(false));
  }, [router]);

  function changeMode(nextMode: Mode) {
    setMode(nextMode);
    setMessage(null);
    setPassword("");
    setShowPassword(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth || busy || registering.current) return;
    const name = displayName.trim();
    if (mode === "signup" && !name) {
      setMessage({ error: true, text: "Enter your name to continue." });
      return;
    }
    setMessage(null);
    setPending(true);
    let accountCreated = profilePending;
    try {
      if (mode === "reset") {
        try {
          await sendPasswordResetEmail(auth, email.trim());
        } catch (error) {
          if (!(error instanceof FirebaseError && error.code === "auth/user-not-found")) throw error;
        }
        setMessage({ error: false, text: "If an account exists for that email, a reset link is on its way." });
      } else if (mode === "signup") {
        registering.current = true;
        const user = profilePending && auth.currentUser
          ? auth.currentUser
          : (await createUserWithEmailAndPassword(auth, email.trim(), password)).user;
        accountCreated = true;
        rememberPendingProfile(user.uid);
        await updateProfile(user, { displayName: name });
        rememberPendingProfile(null);
        clearGuestWorkspace();
        setEntering(true);
        router.replace("/workspace");
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
    } catch (error) {
      if (mode === "signup" && accountCreated) setProfilePending(true);
      setMessage({ error: true, text: accountCreated ? "Your account is ready. Try again to save your name." : authError(error, mode) });
    } finally {
      registering.current = false;
      setPending(false);
    }
  }

  function enterAsGuest() {
    if (busy) return;
    if (!startGuestWorkspace()) {
      setMessage({ error: true, text: "Enable browser storage to continue as a guest." });
      return;
    }
    setEntering(true);
    router.replace("/workspace");
  }

  return (
    <main className="entry-page">
      <EntryBackground />
      <div className="entry-stage">
        <div className="entry-spread">
          <div className="entry-binding" aria-hidden="true"><i /></div>
          <div className="entry-page-block entry-page-block-left" aria-hidden="true" />
          <div className="entry-page-block entry-page-block-right" aria-hidden="true" />
          <div className="entry-bookmark" aria-hidden="true" />
          <div className="entry-folio" aria-hidden="true">
            <div className="entry-imprint">
              <span className="entry-imprint-seal"><BookOpen size={39} strokeWidth={1.38} /></span>
              <span className="entry-imprint-name">NexNote</span>
            </div>
            <span className="entry-folio-ruling" />
          </div>
          <section className="entry-panel" aria-labelledby="entry-title">
            <div className="entry-content">
              <div className="entry-brand"><BookOpen size={18} strokeWidth={1.7} aria-hidden="true" />NexNote</div>
              {mode === "reset" && <button type="button" className="entry-back" onClick={() => changeMode("login")} disabled={busy}><ArrowLeft size={16} /> Back to sign in</button>}
              <h1 id="entry-title">{profilePending ? "Finish your profile" : content.title}</h1>
              <p className="entry-subtitle">{profilePending ? "Save your name to open your workspace." : content.subtitle}</p>
              <form className={`entry-form${auth ? "" : " entry-guest-preview"}`} onSubmit={(event) => void submit(event)}>
                <fieldset disabled={busy || !auth}>
                  {mode === "signup" && (
                    <div className="entry-field">
                      <label htmlFor="entry-name">Full name</label>
                      <div className="entry-input"><UserRound size={17} aria-hidden="true" /><input id="entry-name" type="text" name="name" autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={80} placeholder="Your name" required /></div>
                    </div>
                  )}
                  <div className="entry-field">
                    <label htmlFor="entry-email">Email address</label>
                    <div className="entry-input"><Mail size={17} aria-hidden="true" /><input id="entry-email" type="email" name="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" readOnly={profilePending} required /></div>
                  </div>
                  {mode !== "reset" && !profilePending && (
                    <div className="entry-field">
                      <div className="entry-field-heading"><label htmlFor="entry-password">Password</label>{auth && mode === "login" && <button type="button" className="entry-text-button" onClick={() => changeMode("reset")}>Forgot password?</button>}</div>
                      <div className="entry-input"><LockKeyhole size={17} aria-hidden="true" /><input key={mode} id="entry-password" type={showPassword ? "text" : "password"} name="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={mode === "signup" ? "At least 6 characters" : "Enter your password"} minLength={mode === "signup" ? 6 : undefined} required /><button type="button" className="entry-password-toggle" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((value) => !value)}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div>
                    </div>
                  )}
                  <button type="submit" className="entry-button entry-primary">{auth && entering ? "Opening workspace…" : pending ? "Please wait…" : checking ? "Checking session…" : profilePending ? "Save profile" : content.submit}</button>
                </fieldset>
                {message && <p className={`entry-feedback${message.error ? " entry-feedback-error" : ""}`} role={message.error ? "alert" : "status"}>{message.text}</p>}
              </form>
              {mode !== "reset" && !profilePending && <p className="entry-mode-switch">{mode === "login" ? "New to NexNote?" : "Already have an account?"} <button type="button" className="entry-text-button" onClick={() => changeMode(mode === "login" ? "signup" : "login")} disabled={busy}>{mode === "login" ? "Create an account" : "Sign in"}</button></p>}
              {!profilePending && <div className={`entry-guest${auth ? " entry-guest-secondary" : ""}`}>
                <button type="button" className={`entry-button ${auth ? "entry-secondary" : "entry-primary"}`} onClick={enterAsGuest} disabled={busy}>{entering && !auth ? "Opening workspace…" : "Continue as guest"}</button>
                <p>{auth ? "Guest notes stay in this browser." : "Accounts are unavailable in this preview. Guest notes stay in this browser."}</p>
              </div>}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
