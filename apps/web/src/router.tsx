import { useCallback, useEffect, useState } from "react";
import { endpoints } from "@quire/contracts";
import { AccountPage } from "./features/account";
import { accountReturnPath, authPath } from "./features/account/onboarding-return";
import { finishShareOAuth, keepShareReturnOn, leaveShareSignIn, retainShareReturn } from "./features/account/share-return";
import { ProjectsPage } from "./features/projects";
import { AdminPage } from "./features/admin";
import { MarketingPage } from "./features/marketing";
import { EditorPage } from "./features/editor";
import { parseEditorRoute } from "./features/editor/shared/api";
import { BrandMark, Button, Spinner } from "./ui";
import { createSession } from "./session";
import type { SessionSnapshot } from "./session";

export const webRoutes = [
  "/", "/projects", "/sign-in", "/sign-up", "/verify-email", "/reset-password", "/pricing", "/self-hosting",
  "/institutions", "/institutions/:slug", "/terms", "/privacy", "/security",
  "/settings/:tab", "/admin", "/admin/identity", "/admin/architecture", "/admin/:section",
  "/invitations/:id",
  "/organization-invitations/:id",
  "/projects/:p/edit", "/projects/:p/git", "/projects/:p/agent", "/projects/:p/history",
  "/projects/:p/review", "/projects/:p/logs", "/projects/:p/pdf-diff",
] as const;

const currentPath = () => location.pathname + location.search + location.hash;

export function AppRouter() {
  const [snapshot, setSnapshot] = useState<SessionSnapshot>(null);
  const [expired, setExpired] = useState(false);
  const [session] = useState(() => createSession("", () => { setExpired(true); setSnapshot(null); }));
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [path, setPath] = useState(currentPath);
  const [shareCheck, setShareCheck] = useState<{ path: string; requiresSignIn: boolean } | null>(null);
  const pathname = new URL(path, location.origin).pathname;
  const settings = pathname === "/settings" || pathname.startsWith("/settings/");
  const admin = pathname === "/admin" || pathname.startsWith("/admin/");
  const editor = /^\/projects\/[^/]+\/(edit|git|agent|history|review|logs|pdf-diff)\/?$/.test(pathname);
  const editorRoute = editor ? parseEditorRoute(path) : null;
  const shareToken = editorRoute?.shareToken;
  const shareProject = editorRoute?.projectId;
  const shareBranch = editorRoute?.branch ?? "main";
  const protectedRoute = settings || admin || pathname === "/projects" || editor;
  const checkShare = ready && !error && !snapshot && !expired && Boolean(shareToken);
  const checkingShare = checkShare && shareCheck?.path !== path;
  const redirectToSignIn = ready && !error && !snapshot && protectedRoute
    && (!checkShare || shareCheck?.path === path && shareCheck.requiresSignIn);
  const preserveEditor = redirectToSignIn && editorRoute !== null && expired;
  const navigate = useCallback((target: string, replace = false) => {
    const url = new URL(target, location.origin);
    if (url.origin !== location.origin) { location.assign(url); return; }
    if (replace) history.replaceState(null, "", url);
    else history.pushState(null, "", url);
    const next = currentPath();
    keepShareReturnOn(next);
    setPath(next);
    window.scrollTo({ top: 0 });
  }, []);
  const onSessionChange = useCallback(async () => {
    await session.refresh();
    setSnapshot(session.snapshot);
    if (session.snapshot) setExpired(false);
    setError("");
  }, [session]);
  const signIn = useCallback(() => {
    if (path !== currentPath()) return;
    try {
      const destination = shareToken ? retainShareReturn(path) : authPath("/sign-in", accountReturnPath(path, location.origin));
      navigate(destination ?? "/sign-in", true);
      setExpired(false);
    } catch (cause) {
      if (!(cause instanceof DOMException)) throw cause;
      setError("Allow this tab to store the share link, then retry to sign in.");
    }
  }, [path, shareToken, navigate]);
  useEffect(() => {
    const controller = new AbortController();
    const initialPath = currentPath();
    void session.refresh(controller.signal).then(() => {
      if (!controller.signal.aborted) {
        if (currentPath() === initialPath) {
          const resumed = finishShareOAuth(initialPath, Boolean(session.snapshot));
          if (resumed) navigate(resumed, true);
        }
        setSnapshot(session.snapshot); setReady(true);
      }
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) { setError(cause instanceof Error ? cause.message : "Session unavailable"); setReady(true); }
    });
    return () => controller.abort();
  }, [navigate, session]);
  useEffect(() => {
    const update = () => {
      const next = currentPath();
      keepShareReturnOn(next);
      setPath(next);
    };
    const leave = () => leaveShareSignIn(currentPath());
    const restore = (event: PageTransitionEvent) => { if (event.persisted) leaveShareSignIn(currentPath(), true); };
    window.addEventListener("popstate", update);
    window.addEventListener("hashchange", update);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("popstate", update);
      window.removeEventListener("hashchange", update);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", restore);
    };
  }, []);
  useEffect(() => {
    if (!checkShare || !shareProject || !shareToken) return undefined;
    const controller = new AbortController();
    const complete = (requiresSignIn: boolean) => {
      if (!controller.signal.aborted) setShareCheck({ path, requiresSignIn });
    };
    void session.protectedClient.call(endpoints.projectAccess, {
      params: { p: shareProject }, query: { branch: shareBranch },
      headers: { "x-project-token": shareToken }, body: undefined,
    }, controller.signal).then(result => complete("error" in result && result.error.code === "UNAUTHENTICATED"),
      () => complete(false));
    return () => controller.abort();
  }, [checkShare, path, session, shareProject, shareBranch, shareToken]);
  useEffect(() => {
    if (redirectToSignIn && !preserveEditor) signIn();
  }, [redirectToSignIn, preserveEditor, signIn]);
  useEffect(() => {
    const theme = snapshot?.preferences.theme ?? "system";
    if (theme === "system") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.dataset["theme"] = theme;
    document.documentElement.lang = snapshot?.user.interfaceLanguage ?? "en";
  }, [snapshot]);
  const props = {
    path: pathname === "/settings/connections" ? path.replace("/settings/connections", "/settings/git") : path,
    client: protectedRoute ? session.protectedClient : session.client, navigate, onSessionChange,
    signedIn: ready ? Boolean(snapshot) : undefined,
  };
  const account = ["/sign-in", "/sign-up", "/verify-email", "/reset-password"].includes(pathname) || settings || pathname.startsWith("/invitations/") || pathname.startsWith("/organization-invitations/");
  const marketing = ["/", "/pricing", "/self-hosting", "/institutions", "/terms", "/privacy", "/security"].includes(pathname) || pathname.startsWith("/institutions/");
  if (marketing) return <MarketingPage {...props} />;
  if (!ready || checkingShare) return <main><Spinner label="Loading session" /></main>;
  if (error) return <main className="q-route-state"><BrandMark /><h1>Session unavailable</h1><p role="alert">{error}</p><Button onClick={() => { void onSessionChange().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Session unavailable")); }}>Retry session</Button></main>;
  if (redirectToSignIn && !preserveEditor) return null;
  if (account) return <AccountPage {...props} />;
  if (pathname === "/projects") return <ProjectsPage {...props} />;
  if (admin) return <AdminPage {...props} />;
  if (editor) {
    return <EditorPage {...props} interfaceLanguage={snapshot?.user.interfaceLanguage ?? "en"} signIn={signIn} finishSessionExpiry={preserveEditor ? signIn : undefined} />;
  }
  return <main className="q-route-state"><BrandMark /><h1>Page not found</h1>
    <p>Check the address or ask the person who shared the link for a new one.</p>
    <Button variant="primary" onClick={() => navigate(snapshot ? "/projects" : "/")}>{snapshot ? "Go to projects" : "Go home"}</Button></main>;
}
