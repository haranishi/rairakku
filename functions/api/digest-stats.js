import { handleDigestStats } from '../../server/digest-stats.mjs';

export const onRequest = context => handleDigestStats(context);
