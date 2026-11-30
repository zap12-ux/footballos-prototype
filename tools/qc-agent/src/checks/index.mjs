import * as secrets from './secrets.mjs';
import * as code from './code.mjs';
import * as deps from './deps.mjs';
import * as infra from './infra.mjs';
import * as efficiency from './efficiency.mjs';
import * as ci from './ci.mjs';
import * as budgets from './budgets.mjs';

export const CHECKS = [secrets, code, deps, infra, efficiency, ci, budgets];
export const DEFAULT_CHECKS = CHECKS.filter((c) => !c.OPT_IN).map((c) => c.id);
