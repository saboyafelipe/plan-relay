// Antigravity's "open file" for the shared screens: resolve the plan file, then ask the host for its auxiliary pane.
import { z, type App } from '../../../mcp-app/src/webview/sdk.ts';
import { resolvePlanFileUri } from '../../../mcp-app/src/webview/inline-host.ts';

const ToggleAuxPaneResult = z.object({ isError: z.boolean().optional() }).loose();

/** Resolves a plan-relative file via `pr_resolve_file` and opens it in Antigravity's auxiliary pane when supported. */
export async function openPlanFileInAuxPane(app: App, planDir: string, file: string): Promise<void> {
  try {
    const uri = await resolvePlanFileUri(app, planDir, file);
    if (!uri) return;
    await app.request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri },
      } as unknown as Parameters<typeof app.request>[0],
      ToggleAuxPaneResult,
    );
  } catch {
    // Host surface does not support toggle-aux-pane.
  }
}
