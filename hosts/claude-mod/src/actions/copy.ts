// «Copy command»: the prompt of the action goes to the clipboard of the surface the press came from, through the `copy`
// closure the host builds per render. The pane says whether it was copied, as the VS Code panel's notice does.
import type { Strings } from '@plan-relay/i18n';
import { languagePrompt, type AgentAction } from '@plan-relay/panel/model';
import type { Surface, UiCopyArgs, UiCopyResult } from '../mod-api';
import { errorText, type Notify } from './prompt';

/** `$.ui.copy`, as a closure of the host. */
export type Copy = (args: UiCopyArgs) => Promise<UiCopyResult>;

export function copyAction(copy: Copy, action: AgentAction, strings: Strings, surface: Surface, notify: Notify): void {
  notify(undefined);
  copy({ text: languagePrompt(action, strings.language), surface }).then(
    (result) => notify(result.isCopied ? strings.t('notice.commandCopied') : strings.t('mod.notCopied', result.reason)),
    (error: unknown) => notify(strings.t('mod.notCopied', errorText(error))),
  );
}
