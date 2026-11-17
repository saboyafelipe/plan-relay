// The hooks module Claude Code loads: `export function register(on)`.
import { stringsFor } from '@plan-relay/i18n';
import { createRegister } from './register';

export const register = createRegister(stringsFor());
