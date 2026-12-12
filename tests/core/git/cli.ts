/** Keep the ephemeral token out of process arguments and the checkout's remote URL. */
export function authenticatedGit(secret: string) {
  return async (args: readonly string[], cwd: string) => {
    const child = Bun.spawn(["git", "--config-env=http.extraHeader=QUIRE_GIT_AUTH", "-c", "credential.helper=",
      "-c", "core.hooksPath=/dev/null", ...args], {
      cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore",
      env: {
        ...process.env, GIT_TERMINAL_PROMPT: "0",
        GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
        QUIRE_GIT_AUTH: `Authorization: Basic ${Buffer.from(`git:${secret}`).toString("base64")}`,
      },
    });
    const [out, error, code] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    return { out, error, code };
  };
}
