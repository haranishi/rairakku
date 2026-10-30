import { handlePages } from '../../server/hundred-days-proxy.mjs';

export const onRequest = context => handlePages(context);
