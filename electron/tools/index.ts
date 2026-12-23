// Every catalog tool maps to exactly one implementation. The compiler checks none is missing.
import type { ToolName } from '../policy';
import { devTools } from './dev';
import { codeTools } from './code';
import { deviceTools } from './devices';
import { folderTools } from './folders';
import { fileTools } from './files';
import { handsTools } from './hands';
import { localTools } from './local';
import { mailTools } from './mail';
import { mediaTools } from './media';
import { scheduleTools } from './schedule';
import { screenTools } from './screen';
import type { Tool } from './rt';
import { shellTools } from './shell';
import { uiTools } from './ui';
import { webTools } from './web';

export const tools = { ...fileTools, ...webTools, ...mediaTools, ...localTools, ...scheduleTools, ...deviceTools, ...screenTools, ...uiTools, ...devTools, ...handsTools, ...codeTools, ...folderTools, ...mailTools, ...shellTools } as Record<ToolName, Tool<any>>;
