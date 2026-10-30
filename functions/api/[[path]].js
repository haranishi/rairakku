import { handleDayApi } from '../../server/hundred-days-proxy.mjs';

// /api/contact・/api/runtime は、それぞれのファイルが受ける（具体的な経路が先）。ここに来るのは、残りの /api/*。
export const onRequest = context => handleDayApi(context);
