import { execFile } from "child_process";

/**
 * Attempts to activate a terminal tab matching the given project name.
 * Tries Terminal.app first, then falls back to iTerm2.
 * Silently succeeds if no match is found in either terminal.
 */
export async function jumpToTerminal(projectName: string): Promise<void> {
  // Try Terminal.app first
  const terminalScript = `
tell application "Terminal"
  activate
  repeat with w in windows
    repeat with t in tabs of w
      if name of t contains "${projectName}" then
        set selected tab of w to t
        set index of w to 1
        return "found"
      end if
    end repeat
  end repeat
end tell
`;

  try {
    const result = await runOsascript(terminalScript);
    if (result.trim() === "found") return;
  } catch {
    // Terminal.app may not be running or accessible; continue to iTerm2
  }

  // Fall back to iTerm2
  const itermScript = `
tell application "iTerm"
  activate
  repeat with w in windows
    repeat with t in tabs of w
      repeat with s in sessions of t
        if name of s contains "${projectName}" then
          select t
          select s
          set index of w to 1
          return "found"
        end if
      end repeat
    end repeat
  end repeat
end tell
`;

  try {
    await runOsascript(itermScript);
  } catch {
    // iTerm2 may not be running or accessible; silently fail
  }
}

function runOsascript(script: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    execFile(
      "/usr/bin/osascript",
      ["-e", script],
      { timeout: 5000 },
      (error, stdout, stderr) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(stdout);
      }
    );
  });
}
