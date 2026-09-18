import { handleRuntime } from '../../server/contact.mjs';

export const onRequest = context => handleRuntime(context);
